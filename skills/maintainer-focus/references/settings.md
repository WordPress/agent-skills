# Settings and audience

Read these from the request or the scheduled task's prompt. Use the default for
anything not given, and list the values you used at the end of the report.

| Setting | Meaning | Default |
|---|---|---|
| `SCOPE` | One of: `repo:OWNER/NAME`; several `repo:` entries; `org:OWNER` | the current repository |
| `EXCLUDE_REPOS` | Repos to drop from an org scope (archived, forks, mirrors) | none |
| `PEOPLE` | GitHub logins the report is for. `REVIEWER` is accepted as another name for a one-person list | the signed-in user (`gh api user --jq .login`) |
| `TEAMS` | Teams as `ORG/team` that are also part of the audience: their review requests and mentions count | none |
| `INCLUDE_REVIEWED` | Also include PRs someone in `PEOPLE` already reviewed that moved since | yes |
| `INCLUDE_AUTHORED` | Also list open PRs authored by someone in `PEOPLE` | yes for one person, no for a team (a team queue is about other people's work waiting on the team) |
| `LAYOUT` | `by-action` (grouped by action) or `ranked` (one queue, most important first, PRs and issues together, whatever the repo) | `by-action` |
| `INCLUDE_ISSUES` | Also report on issues (see `issues.md`) | yes |
| `ISSUE_BUCKETS` | Issue lists to build: `assigned`, `waiting`, `new`, `untriaged` | all four |
| `UNTRIAGED_QUERY` | What "not triaged yet" means in these repos: search qualifiers, or `missing type or milestone` (see `issues.md`) | `no:label` |
| `CADENCE` | `daily`, `weekdays` or `weekly` | weekly |
| `SINCE` | Start of the comparison window | the previous report's date; else 1 day (daily), the previous weekday (weekdays, so Monday looks back to Friday), 7 days (weekly) |
| `STALL_DAYS` | Days with no activity before an item counts as stalling | 3 for daily or weekdays, 7 for weekly |
| `DEEP_LIMIT` | Most PRs to assess in full; the rest get a one-line triage | 40 |
| `ISSUE_LIMIT` | Most issues to assess in full; the rest get a one-line triage | 30 |
| `REPORT_DIR` | Where reports are saved and the previous one is read | `./pr-reviews/` |
| `DELIVERY` | Where the summary goes: `reply` (this session), a Slack channel, an artifact page, or a file only | `reply` |

Check access with `gh api user --jq .login`. Do not rely on `gh auth status`: in
some cloud sessions it reports an invalid token while `gh api` works.

## The audience

The audience is everyone in `PEOPLE` plus the `TEAMS`. Wherever this skill says
"the reviewer", read "anyone in the audience", and `REVIEWER` in a query means one
login from `PEOPLE`.
- Run each query that names `REVIEWER` once per person, then merge the results.
  Repeating a qualifier in one search (`review-requested:a review-requested:b`)
  does not OR them.
- Run each team query once per team. Team member lists
  (`orgs/ORG/teams/SLUG/members`) need org read access and are blocked in some cloud
  sessions; when you can't list members, the team queries still cover requests and
  mentions sent to the team.
- With more than one person in the audience, write "the team" instead of "you", and
  give every item a suggested **owner**: the audience member already requested or
  assigned; else the one who last reviewed or commented; else "anyone". Never pick
  an owner from a guess about who knows the code.
