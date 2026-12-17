# Compare, write and deliver the report

## Compare with the last report

If `REPORT_DIR` holds an earlier report, compare against the newest one. Otherwise
work it out from GitHub for the window starting at `SINCE`, and say so in the report.

| Section | From the previous report | Without one |
|---|---|---|
| Merged or closed | In last report, now closed | PRs: `SCOPE is:pr is:closed closed:>=SINCE` with no reviewer qualifier, then keep PRs the reviewer or a listed team reviewed, was requested on, or authored (reviews list, or `review_requested` events in the timeline). Review requests are removed on review or merge, so `review-requested:` alone misses most of them. Issues: `SCOPE is:issue is:closed closed:>=SINCE involves:REVIEWER` |
| New | Not in last report | `created:>=SINCE`, plus PRs whose `review_requested` timeline event for the reviewer or a team is inside the window |
| Changed | Action, CI, conflicts, reviews, labels or assignees differ | Commits, reviews or comments by people dated inside the window |
| Stalling | Same action as last time and no activity for `STALL_DAYS` | No activity for `STALL_DAYS` |

Timeline events for one PR:
`gh api "repos/$R/issues/$N/timeline?per_page=100" --jq '.[] | select(.event=="review_requested") | [.created_at, (.requested_reviewer.login // .requested_team.slug)] | @tsv'`

Also correct anything an earlier report got wrong, and say so.

## Write the report

Save it to `REPORT_DIR/YYYY-MM-DD.md` (add `-HHMM` if more than one run a day).
Use this shape:

```markdown
# Maintainer Focus: SCOPE, YYYY-MM-DD

One sentence: how many open PRs and issues, who they wait on, and that nothing was posted to GitHub.

## Do this week            <- "Do today" for daily or weekdays; always first, it is the most actionable part
| Action | PRs | Issues |
|---|---|---|
| **Approve & merge** | [#123](url) (one-line reason), ... | |
| **Answer** | | [#456](url) (who is waiting), ... |

## Trend                  <- see "Trend" below

## Since DATE              <- previous report's date, or SINCE with "(worked out from GitHub)"
**Merged or closed (n):** ...   <- PRs and issues, labelled
**New (n):** ...
**Changed:** ...
**Stalling:** ...

## Pull requests
### <Action group>         <- one section per PR action, in the order of the PR action table in `pull-requests.md`
**[#123 Title](url)** (author) · repo name when the scope has more than one repo · "addresses #N" when it fixes an issue
- what it changes · size · CI · conflicts
- review state in one or two bullets
→ **Action.** One-line reason. Risk level.

## Issues
### <Action group>         <- one section per issue action, in the order of the issue action table in `issues.md`
**[#456 Title](url)** (author) · type · milestone · assignee
- what it asks for · who is waiting on whom, since when · linked PRs
→ **Action.** One-line reason.

## Triage only             <- PRs beyond DEEP_LIMIT and issues beyond ISSUE_LIMIT, one line each

## Settings used
SCOPE, PEOPLE, TEAMS, LAYOUT, CADENCE, SINCE, ISSUE_BUCKETS, and anything that could not be checked.
```

For several repos or an org, add the repo name to each line, and group the
summary table by repo when it would otherwise pass about 30 rows (`by-action` only). For an
issues-only or PRs-only report, drop the empty column and the empty part. Items
the filters dropped are not listed anywhere.

### Trend

Put a short "Trend" section right after the action table ("Do this week", or the
Queue table with its "Waiting on others" line), in both layouts:

- **Queue now**, one line: PRs waiting on the audience (new this period, median age,
  how many older than 90 days), untriaged issues, and open issues from outside
  reporters with no reply.
- **A table, one row per period, newest last, at most the last 4 periods:** PRs opened,
  merged and closed unmerged; open PRs at the end; issues opened and closed; open
  issues at the end. Read earlier rows from the previous reports. With none (first
  run), work them out from GitHub, for example for one week:
  `SCOPE is:pr is:merged merged:A..B`, `SCOPE is:issue is:closed closed:A..B`, and
  for the open count at the end of B: `SCOPE is:pr is:open created:<NEXT` plus
  `SCOPE is:pr is:closed created:<NEXT closed:>=NEXT`. Date ranges `A..B` include both
  ends, so end each period the day before the next one starts. Use `per_page=1` and
  read `total_count`. Split a long list of `repo:` qualifiers into several queries (a
  search query is limited to 256 characters) and add the counts.
- **For a team, a second small table:** PRs the audience reviewed that merged
  (`is:merged merged:A..B reviewed-by:LOGIN -author:LOGIN`, once per person, deduped)
  and issues assigned to the audience that closed.
- One or two sentences on the direction, for example "open PRs rose because more were
  opened than merged". Note anything the counts miss, such as repos that commit
  outside GitHub.

On an org-wide scope, count only the repos the issue part covers, and say which.

### Ranked layout (`LAYOUT: ranked`)

Replace "Do this week" and the action groups with one queue of PRs and issues
together, ranked by what most needs the audience now, whatever the repo or type:

1. Someone outside the audience is blocked only on the audience and the step is
   small: merges, and approvals of green, low-risk PRs.
2. A contributor waiting on an answer, a decision or an assignment, longest wait first.
3. Release or risk: in the current milestone or release, security or privacy, a bug
   in a shipped feature, a regression.
4. Reviews and re-reviews, longest wait first; at equal wait, smaller first.
5. Untriaged issues that made the cut.
6. Pings to authors or other reviewers.

Wait items get no rank: name them in one line under "Waiting on others", right below
the Queue table. The Queue comes first in the report, then "Trend" and "Since", then
the entries.

```markdown
## Queue
| # | Item | Action | Why now | Owner | Size |
|---|---|---|---|---|---|
| 1 | [owner/repo#123 Title](url) · PR | Approve & merge | approved, green, release blocker | @login | S |
| 2 | [owner/repo#456 Title](url) · Issue | Answer | volunteer waiting 6 days to be assigned | @login | S |

## 1. owner/repo#123 Title     <- one entry per ranked item, in queue order, using the PR or issue entry shape
```

Drop the Owner column when the audience is one person. Size is S, M or L, from
the diff size for a PR and the scope of the ask for an issue. Keep the "Since" and
"Triage only" sections as in the `by-action` shape.

## Deliver

Post a short summary to `DELIVERY`: the counts (open PRs and issues, new, merged or
closed), the 3 to 5 actions that matter most with links, and where the full report
is. Say plainly that nothing was posted to GitHub.
