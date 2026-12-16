# Pull requests: find, collect facts, pick an action

## Find the PRs

Put the scope qualifiers in front of every query. Several `repo:` qualifiers in one
query are OR-ed together. Use the GitHub MCP search tool only if `gh` is missing.

| Bucket | Query |
|---|---|
| Requested from the reviewer, directly **or** through any of their teams | `SCOPE is:pr is:open review-requested:REVIEWER` |
| Requested from the reviewer directly only | `SCOPE is:pr is:open user-review-requested:REVIEWER` |
| Requested from a team | `SCOPE is:pr is:open team-review-requested:ORG/team` (one query per team) |
| Already reviewed by the reviewer | `SCOPE is:pr is:open reviewed-by:REVIEWER` |
| Authored by the reviewer | `SCOPE is:pr is:open author:REVIEWER` |

```bash
gh api -X GET search/issues -f q="org:acme is:pr is:open review-requested:octocat" \
  -f per_page=100 -f page=1 \
  --jq '.total_count, .incomplete_results, (.items[] | [(.repository_url|sub(".*/repos/";"")), .number, .draft, .updated_at, .user.login, .title] | @tsv)'
```

Then:
- **Dedupe** by `owner/repo#number`. A PR can match several buckets; the reviewer's
  own PR never matches `review-requested:` but can match a team query. File it
  under "Your own PRs", or drop it when `INCLUDE_AUTHORED` is no.
- **Reviewed bucket:** keep a PR only if, after the reviewer's latest review, a
  commit landed, their review was dismissed, someone else requested changes, or a
  comment mentions or asks them something (read the last comments, `pull-requests.md`). Leave
  the rest out of the report entirely.
  GitHub removes a review request once the person reviews, so without this bucket a
  PR they already reviewed drops out of sight when it moves again.
- **Drafts:** search items carry `draft`. Keep drafts, mark them, and default their
  action to Wait unless the author asked for early feedback.
- **Bots:** group dependency-bot PRs (Dependabot, Renovate) into one line per repo.
- Page with `page=N` until you have `total_count` items. Search returns at most 1,000
  results per query; if `incomplete_results` is true, say so in the report.
- Check your counts against the search totals before writing the report.

## Collect the facts for each PR

Work in two passes when there are more PRs than `DEEP_LIMIT`:

1. **Pre-pass, every PR:** the first three calls below (details, requested
   reviewers, reviews). That is enough to rank them.
2. **Full pass, top `DEEP_LIMIT`:** all the calls below, for the PRs ranked first by:
   the reviewer is the only blocker (approvals from others are in, or they are the
   only requested reviewer), then approved and ready to merge, then longest wait
   since the review was requested. Everything else gets one triage line.

```bash
R=OWNER/NAME; N=123
gh api repos/$R/pulls/$N --jq '{title,draft,mergeable,mergeable_state,additions,deletions,changed_files,created_at,updated_at,head:.head.sha,author:.user.login,milestone:.milestone.title,labels:[.labels[].name]}'
gh api repos/$R/pulls/$N/requested_reviewers --jq '{users:[.users[].login],teams:[.teams[].slug]}'
gh api "repos/$R/pulls/$N/reviews?per_page=100" --jq '.[] | [.user.login,.state,.submitted_at,.commit_id[0:7]] | @tsv'
# Full pass only:
gh api "repos/$R/pulls/$N/commits?per_page=100" --jq '.[-1] | [.sha[0:7], .commit.committer.date] | @tsv'
# CI: keep only the newest run of each check name (re-runs leave old failures behind)
gh api "repos/$R/commits/HEAD_SHA/check-runs?per_page=100" --jq '.check_runs | group_by(.name) | map(max_by(.started_at)) | .[] | select(.conclusion != "success" and .conclusion != "skipped" and .conclusion != "neutral") | [.name,.status,.conclusion] | @tsv'
gh api "repos/$R/commits/HEAD_SHA/status" --jq '.statuses[] | select(.state != "success") | [.context,.state] | @tsv'   # older status API, used by some CI services
gh api "repos/$R/issues/$N/comments?per_page=100" --jq '.[-5:][] | [.user.login,.created_at,(.body[0:200])] | @tsv'
```

If `check-runs` reports `total_count` over 100, fetch `page=2` and onward too.
Requested teams come only from `requested_reviewers`; some MCP "get pull request"
tools leave them out. `mergeable` can be `null` on the first call while GitHub
computes it; call again a few seconds later.

`mergeable_state` values: `clean` ready; `dirty` merge conflicts; `blocked` waiting
on required reviews or checks (normal for unreviewed PRs); `behind` needs an update
from the base branch; `unstable` mergeable but a non-required check is failing.

Record for each PR in the full pass:
- what it changes, in one sentence, and whether it is a draft
- age, last activity, and who acted last. **Activity** means a commit, a review or a
  comment by a person; bot comments and labels do not count.
- size (+/−, files) and a risk level: low, medium or high, with the reason
- conflicts and CI on the head commit, naming failing checks and saying when a
  failure looks like infrastructure (timeouts, 404 or 5xx downloads, cancelled runs)
- review state: approvals on the current head (compare the review's `commit_id` with
  the head SHA), approvals dismissed by later pushes, standing change requests from
  anyone, open questions to the reviewer, whether the author answered requested
  changes, and commits since the reviewer's last review
- milestone and labels if the repo uses them

When there are many PRs and you can run sub-agents, split the full pass among a
few read-only workers. Tell each worker the hard rule above and give it this list.

## Pick one action per PR

| Action | When |
|---|---|
| **Approve & merge** | Approved on the current head, CI green or failing only on infrastructure, no conflicts, and the reviewer can merge |
| **Approve** | Small or low-risk, green, and only the reviewer's approval is missing |
| **Re-review** | New commits since the reviewer's review, or their approval was dismissed |
| **Needs your eyes** | Not yet reviewed by the reviewer and they are a blocker, including a team request nobody on the team has picked up |
| **Decision only you can make** | The author is waiting on a direction or product call from the reviewer |
| **Request changes** | You found a concrete problem the reviewer should raise |
| **Ping author** | Waiting on the author for longer than `STALL_DAYS`: conflicts, red CI, unanswered feedback |
| **Ping reviewers** | Waiting on someone else's review for longer than `STALL_DAYS` |
| **Your own PRs** | Authored by the reviewer: get a reviewer, rebase, answer feedback, merge |
| **Wait** | Feedback is fresher than `STALL_DAYS`, or blocked on running CI, another PR, upstream, or a draft |
| **Close** | Superseded, duplicate, or no activity for `STALL_DAYS` × 4 |
| **Remove yourself** | Someone else clearly owns the review |

When more than one action fits, pick the one that unblocks the PR first, in this
order: Ping author (conflicts or red CI must be fixed before anything else) >
Decision only you can make > Re-review > Needs your eyes > the rest. Mention the
next action in the reason, for example "rebase first, then re-review".
Give the reason in one line, and name the person to ping.

## WordPress projects

- `WordPress/wordpress-develop` PRs are never merged on GitHub. A committer commits
  the change through SVN against a Trac ticket, so "Approve & merge" becomes
  "Approve & commit", and review that happens on Trac does not show on the PR.
  Name the Trac ticket when the PR links one.
- Gutenberg and most plugin repos merge on GitHub as usual.
- Team requests for WordPress.org teams need a scope qualifier in search
  (`org:WordPress team-review-requested:WordPress/TEAM`); unscoped team queries
  can fail.
