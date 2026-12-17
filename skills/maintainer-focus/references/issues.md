# Issues: find, collect facts, pick an action

Skip issues when `INCLUDE_ISSUES` is `no`.

## Find them

| Bucket | Query | Keep |
|---|---|---|
| `assigned` | `SCOPE is:issue is:open assignee:REVIEWER` | all |
| `waiting` | `SCOPE is:issue is:open involves:REVIEWER updated:>=SINCE`, plus `team:ORG/team updated:>=SINCE` per team | see the waiting rule below |
| `new` | `SCOPE is:issue is:open created:>=SINCE -author:REVIEWER` | all, minus ones the reviewer has already commented on |
| `untriaged` | `SCOPE is:issue is:open UNTRIAGED_QUERY` | only the ones worth attention now, by the untriaged ranking below; none is a fine answer |

**Waiting rule.** `updated:` also moves on label, milestone, project-board and
cross-reference events, so it only gives candidates. For every candidate, read the
last comments by people (the comments call below) and keep the issue only when the
latest comment by a person is **not** the reviewer's **and** at least one of these
holds: it mentions or asks the reviewer (or a listed team) something; it asks for a
decision or to be assigned; or the issue was opened by or assigned to the reviewer
and the comment is not addressed to someone else. An issue with no comments by
people stays only through `assigned`.

**Activity** for an issue means a comment by a person. Label, milestone,
project-board and `connected` events do not count, and neither does `updated_at`.

**Untriaged.** Check how the repos use milestones and labels before trusting
`UNTRIAGED_QUERY`. If almost every issue sits in a catch-all milestone such as
"Future Release", `no:milestone` finds nothing; use `no:label` or the repo's own
"needs triage" label instead, and say which you used. Search issue types with
`type:Bug`; `no:type` is ignored by search. Where a repo triages with issue types
(the issue's `type` field is set on most issues), set `UNTRIAGED_QUERY` to
`missing type or milestone`: search `SCOPE is:issue is:open`, page through all of
it, and keep items where `.type == null or .milestone == null`.

**Untriaged ranking.** Don't list the backlog. Read every untriaged issue (details
and last comments) and report only the ones worth the reviewer's time this period,
most important first, each with the reason it made the cut. Raise an issue for:
- a bug that breaks a shipped feature, loses data, causes a fatal error, or touches
  security or privacy
- a reporter from outside the team with no reply from a maintainer yet, oldest first
- demand: several 👍, duplicates, or more than one reporter
- a volunteer offering to work on it, or another issue or PR blocked on it
- a link to the current milestone or release
Leave out ideas with no traction, the reviewer's own notes-to-self, and anything
already answered. Issues untouched for `STALL_DAYS` × 12 or more go under Close
only when they are clearly obsolete. End with one line: how many other untriaged
issues there are and that they can wait. If nothing makes the cut, say so in one line.

`involves:` covers issues the reviewer opened, is assigned to, commented on or is
mentioned in. `team:ORG/team` matches issues that mention the team; a 0 there can
be real or can mean the token can't see the team, so note it in "Settings used".
On a whole org, `new` and `untriaged` can be large: keep them to repos the reviewer
maintains, and rank with the same rules as untriaged.

Dedupe across buckets. **An issue with an open PR in scope that addresses it is
not listed under Issues: the reviewer's focus is the PR.** If that PR is already in
the PR part, add "addresses #N" to its entry. If it is not (nobody requested the
reviewer, for example), add the PR to the PR part with its own action and the
"addresses #N" note. Only when PRs are excluded from the report does the issue keep
its own entry, naming the PR and its state.

**Two passes when there are more than `ISSUE_LIMIT`:** the pre-pass is the details
and comments calls for every candidate (the waiting rule needs the comments anyway).
Assess in full, in this order: Answer or Decide (someone is waiting on the
reviewer), then assigned, then new, then untriaged. The rest get one triage line.

## Collect the facts

```bash
R=OWNER/NAME; N=456
gh api repos/$R/issues/$N --jq '{title,labels:[.labels[].name],type:.type.name,milestone:.milestone.title,assignees:[.assignees[].login],author:.user.login,comments,created_at,updated_at,thumbs_up:.reactions["+1"]}'
# Last comments by people (bots left out)
gh api "repos/$R/issues/$N/comments?per_page=100" --jq '[.[] | select(.user.type != "Bot")] | .[-3:][] | [.user.login,.created_at,(.body[0:200]|gsub("\n";" "))] | @tsv'
# PRs that reference the issue, with state and merge date (forks and other repos show up too)
gh api "repos/$R/issues/$N/timeline?per_page=100" --jq '.[] | select(.event=="cross-referenced" and .source.issue.pull_request != null) | [.source.issue.repository.full_name, .source.issue.number, .source.issue.state, (.source.issue.pull_request.merged_at // "")] | @tsv'
```

Only a merged PR in the same repo (`full_name` equal to `R`), or one in another
repo the scope covers that says it fixes the issue, counts as a fix. PRs in forks
are context, never a reason to close.

Record for each issue: what it asks for in one sentence; type, labels, milestone and
assignees; age and last activity by a person; who is waiting on whom and since when;
linked PRs and whether one merged; 👍 count when it signals demand.

## Pick one action per issue

| Action | When |
|---|---|
| **Answer** | Someone asked the reviewer a question, or asked to be assigned, and is waiting |
| **Decide** | A direction, scope or priority call only the reviewer can make |
| **Triage** | Matches `UNTRIAGED_QUERY` or is new: suggest the type, labels, milestone and priority |
| **Assign or find an owner** | Ready to work on, nobody assigned, or a volunteer offered |
| **Close** | A linked PR merged and fixed it, a duplicate, answered, or no activity for `STALL_DAYS` × 4. Not a tracking issue with unticked checklist items, and not one someone reopened after a merge: name what is left instead |
| **Ping** | Waiting on the assignee or reporter for longer than `STALL_DAYS` |
| **Wait** | The last word is the reviewer's and is fresher than `STALL_DAYS` |

Give the reason in one line, and say who is waiting.
