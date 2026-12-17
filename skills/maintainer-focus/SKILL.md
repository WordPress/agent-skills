---
name: maintainer-focus
description: "Use when a maintainer or a team asks what needs them this week (or today) across one WordPress repo, several repos or a GitHub org: a read-only, ranked report of open pull requests and issues waiting on them, with one recommended action per item and what changed since the last report."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+) projects hosted on GitHub. Needs bash and the GitHub CLI (gh) signed in with read access. Read-only: never writes to GitHub."
---

# Maintainer Focus

A read-only report that tells a maintainer, or a team of maintainers, what to do
with each open pull request waiting on their review (merge, approve, review, ping,
close or wait) and each open issue waiting on them (answer, decide, triage, assign,
close or wait), ranked, with what changed since the last report.

**Hard rule: read-only.** Never comment on, review, approve, request changes on,
label, assign, merge, close or otherwise write to any issue or pull request. Only
read, assess and report. Use `gh api` GET requests only.

## When to use

- "What PRs and issues need me (or my team) this week?"
- A daily or weekly scheduled run that keeps a maintainer's queue in one place.
- A high volume of incoming pull requests and issues, including AI-assisted ones,
  where the maintainer needs to decide where limited review time goes.

## Inputs required

- `SCOPE`: one repo (`repo:WordPress/ai`), several `repo:` entries, or `org:OWNER`.
- The audience: `PEOPLE` (GitHub logins) and/or `TEAMS` (`ORG/team`). Defaults to
  the signed-in user.
- `CADENCE`: `daily`, `weekdays` or `weekly` (default weekly).
- Where to save reports (`REPORT_DIR`), so the next run can compare.

All settings and defaults: `references/settings.md`.

## Procedure

1. Confirm access: `gh api user --jq .login`. Read the settings and list the values
   used. (`references/settings.md`)
2. Find the pull requests waiting on the audience: review requests (person and team),
   PRs they reviewed that moved since, and, for one person, their own PRs. Dedupe.
   (`references/pull-requests.md`)
3. Collect the facts for each PR: review state on the current head, CI (newest run
   per check), conflicts, size, who acted last. Pick one action per PR.
   (`references/pull-requests.md`)
4. Find and assess issues: assigned, waiting on a reply, new, and untriaged (ranked;
   only the ones worth time this period). An issue with an open PR is listed as that
   PR with "addresses #N". (`references/issues.md`)
5. Compare with the newest report in `REPORT_DIR`, or work out the window from
   GitHub on the first run. (`references/report.md`)
6. Write the report: the action table (or ranked queue) first, then Trend, then
   Since, then one short entry per item. Save it as `REPORT_DIR/YYYY-MM-DD.md`.
   (`references/report.md`)
7. Deliver a short summary: counts, the 3 to 5 actions that matter most with links,
   and where the full report is. Say plainly that nothing was posted to GitHub.

## Verification

- Counts in the report match the search `total_count` values (note
  `incomplete_results` if GitHub reports it).
- Every listed item has exactly one action and a one-line reason naming who is waiting.
- No item appears twice, and no issue is listed separately from the open PR that
  addresses it.
- The report file exists in `REPORT_DIR`, and nothing was written to GitHub.

## Failure modes / debugging

- Treating `review-requested:` as direct requests only. It includes requests that
  reach the reviewer through a team; use `user-review-requested:` for direct only.
- Losing PRs the reviewer already reviewed. The request is removed when they review,
  so query `reviewed-by:` too.
- Reading an approval as current when later pushes dismissed it.
- Reporting a check as failing when a later re-run passed. Keep the newest run per name.
- Calling red CI a code problem when it is a timed-out download or a flaky shard.
- Listing every issue that mentions the reviewer. Most old mentions need nothing;
  keep only the ones where someone is waiting on them now.
- Recommending an issue be closed as fixed without checking that the linked PR merged.
- In a cloud run, assuming the previous report is on disk. Each run starts from a
  fresh clone, so keep reports in a repository the task commits to, or use the
  "Without one" column.
- `team-review-requested:` queries that fail or return nothing: add a scope
  qualifier (`org:OWNER`) and check that the token can see the team.
- An invalid `repo:` qualifier makes the whole search fail. Forks are hidden from
  repository search unless `fork:true`, but issue and PR search work on them.

## Escalation

- The token can't read a repo or team in scope: stop and ask for access rather than
  reporting a partial queue as complete.
- A recommendation depends on a product or release decision: list it as "Decide" for
  the audience; never act on it.
- Anything that would need a write to GitHub: put it in the report as a recommended
  action for a person to take.
