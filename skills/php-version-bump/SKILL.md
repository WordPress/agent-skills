---
name: php-version-bump
description: "Use when raising the minimum PHP version a WordPress plugin or theme supports, extending the PHP version it is tested up to, or checking whether it works on a specific PHP range. Takes a path and the min/max versions, gathers evidence (PHPCompatibility 10, php -l on every version, Composer installs from the lock, the test suite on both ends of the range, a runtime check on the newest), then reports or applies the header, Composer, CI and code changes. Triggers: bump minimum PHP, raise Requires PHP, drop PHP 7.4, test up to PHP 8.5, PHP compatibility check."
compatibility: "Targets WordPress 7.0+ (PHP 7.4.0+). Needs bash, php and composer on the host; Docker for per-version checks; wp-env (or the repo's own test setup) for test and runtime runs."
---

# PHP version bump

Raise the PHP range a WordPress plugin or theme supports to `<min>`–`<max>`, with evidence that it runs on both ends. Removes code that only existed for PHP below `<min>`; does not modernize syntax (worthwhile modernizations are listed as suggestions).

**What the range means:**

- `<min>` is declared: the main plugin file's `Requires PHP` header (a theme's `style.css`), `composer.json` `require.php`, and the main file's bootstrap guard. A `readme.txt` `Requires PHP` line is updated only if it already exists.
- `<max>` is proven: the CI test matrix. The PHPCompatibility `testVersion` stays open-ended (`<min>-`), so new PHP versions are checked as soon as the sniffs for them exist.

WordPress has no "tested up to PHP" header. Don't invent one. Don't change the WordPress `Requires at least` or `Tested up to` headers.

**Evidence and its blind spots.** Each layer catches what the others miss, so run all of them:

| Layer | Catches | Misses |
|---|---|---|
| PHPCompatibility 10 (`scripts/check.sh`) | Removed and deprecated functions, constants, syntax, `E_USER_ERROR`, implicit nullable params | Dynamic properties, `null` passed to internal functions, `setAccessible()`, anything decided at runtime |
| `php -l` on every version (`scripts/check.sh`) | Parse errors and compile-time deprecations, from the real engine | Runtime behaviour |
| Composer install from the lock on `<min>` and `<max>` (`scripts/check.sh`) | Locks that no longer install, such as a stale `platform-overrides` or packages that need a newer PHP | Whether the code works |
| Tests on `<min>` and `<max>`, runtime check on `<max>` (`references/runtime-checks.md`) | Runtime deprecations in own and bundled code, behaviour changes | Code paths nothing exercises |

PHPCompatibility 9.x (the 9.3.5 that `phpcompatibility-wp` 2.x installs) has no sniffs for PHP 8.1 or later. A clean 9.x scan says nothing about an 8.x range. The script uses `phpcompatibility-wp` 3.x (PHPCompatibility 10) from its own cache folder, never from the project.

## When to use

- Raising a plugin's or theme's minimum PHP (`Requires PHP`, dropping 7.4, and so on).
- Adding a newer PHP version to what it is tested on.
- Checking, without changing anything, whether it works across a PHP range.

## Inputs required

- **Path** to the plugin or theme (default: the current directory). It must have a top-level PHP file with a `Plugin Name:` header, or a `style.css` with `Theme Name:`.
- **`<min>` and `<max>`** as `X.Y`. Accept `8.2 8.5`, `8.2-8.5` or `min=8.2 max=8.5`.
- `wp-project-triage` output, if available, for the test and tooling setup.
- Whether the user wants a report only, or the changes applied (asked after the report).

## Procedure

### 1) Resolve the target and the range

1. **Path.** If the directory holds several plugins, ask which one. Run `git -C <path> status --short` and `git -C <path> branch --show-current`, and mention uncommitted changes. Don't switch or create branches unless the user asks.
2. **Versions.** If either is missing, ask the user. Show the current `Requires PHP` and suggest the newest released PHP as `<max>`. Use defaults only when no one can answer, and then say so in the summary.
3. **Sanity checks.**
   - If `<min>` is below the current minimum, this is a lowering; confirm it before going on.
   - If you can reach php.net, read https://www.php.net/supported-versions.php for when `<min>` stops getting security fixes. If that is within about six months, put it in the report as a maintainer decision: a higher `<min>` may be the better target.
   - `<max>` must be a released version. The script reports an unreleased one as missing a Docker image.

### 2) Gather the static evidence (deterministic)

```bash
bash skills/php-version-bump/scripts/check.sh <path> <min> <max>
```

The script sits in this skill's own `scripts/` folder. If the skill is installed somewhere else (`.claude/skills/`, `.codex/skills/`, `.github/skills/`, a home-directory skills folder), run it from there.

- **Requirements:** `php` and `composer` on the host. Docker for `php -l` and the install checks (`--no-docker` skips them).
- **First run:** installs PHPCompatibility into `~/.cache/php-version-bump/` and pulls `php:X.Y-cli` images. After that it takes under a minute.
- **Side effects:** none. It writes nothing in the target. Any check that cannot run prints `SKIPPED: <reason>`, and the run continues.
- **Old minimum:** the script reads it from the `Requires PHP` header committed at `HEAD`. If the target is not a git repo, or the header change is already committed, pass `--old-min=<X.Y>` so the "remaining mentions" list still appears.
- **Before reading the output:** if `vendor/` is not installed, run the project's `composer install` first. Otherwise shipped third-party code is not scanned.

Read all of the output:

- **Section 1 (inventory)** is your edit list. Also open every workflow file in `.github/workflows/`, and any other CI config the repo has (`.gitlab-ci.yml`, `.circleci/config.yml`, `bitbucket-pipelines.yml`, `.travis.yml`): the script lists GitHub Actions lines only, and other CI files show up only where they mention the old minimum. Matrices written as block lists, bash arrays, `include:` entries, `WP_ENV_PHP_VERSION` and single `php-version:` pins in lint, build and release jobs don't all fit one line pattern.
  - **Remaining mentions of the old minimum** cover every tracked text file: docs sites, Playground blueprints, release or build Composer files, test helpers and static-analysis config. A comment that explains old-PHP behaviour usually marks a workaround to remove.
  - **WordPress minimum:** lines that state the plugin's WordPress minimum and disagree with the header's `Requires at least` are stale.
  - **Held-back dependencies:** an exact pin or an `audit.ignore` entry whose reason cites the old PHP version.
- **Own-code findings** in sections 2–4 are yours to fix. First check where each file lives: the script treats only `vendor/`, `vendor-prefixed/`, `vendor_prefixed/` and `third-party/` as third-party. A finding in a library bundled under another folder (`lib/`, `libraries/`, `packages/`, `includes/vendor/`) is a third-party finding.
- **Third-party findings** (`vendor/…`, `vendor-prefixed/…`) are leads, per package. Vendor code often guards these itself.
- **Section 5 (Composer).** `FAILS` before you change anything is a pre-existing problem; report it as one. Note the lock's `platform-overrides`: if it sits below `<min>`, the lock must be refreshed.
- **The repo's own PHPCompatibility.** If the inventory shows 9.x, its existing `testVersion` checks are blind to PHP 8.1+. Report that, with a PHPCompatibility 10 pin as the suggested fix (`references/apply-changes.md`).

### 3) Runtime baseline on `<max>`

On the unchanged code, run the test suite and the runtime check on `<max>`, following `references/runtime-checks.md`. This is the evidence a report needs (deprecations only show at runtime). It is also the baseline that tells pre-existing failures apart from new ones later.

Starting wp-env on a new PHP version takes a minute or two. Keep this `<max>` environment for the verification run instead of rebuilding it, but restart it before comparing (see the caching note in the reference).

If Docker or the test runner is unavailable, record it as not run, with the exact command a maintainer should run. Don't present a skipped check as passed.

### 4) Report, then ask

Summarize:

1. **Touchpoints:** each with its current value and the target value.
2. **Own-code findings:** file:line and the PHP version that introduces each.
3. **Third-party findings:** per package, saying whether it ships (`require`) or is dev-only (`require-dev`), and whether a newer release inside the current constraint fixes it (`composer show -a <pkg>`).
4. **Composer state,** including how the lock will be refreshed.
5. **Dependencies held back for the old minimum:** each pin or audit ignore, the release it can move to, and the advisories that lifting it clears.
6. **WordPress-minimum drift:** each line that disagrees with the header.
7. **Workarounds for PHP below `<min>`** that can go.
8. **Runtime results on `<max>`.**
9. **Decisions maintainers must make.**
10. **Every check that did not run, and why.**

Items 5 and 6 go beyond the version itself, so list them separately; a maintainer may want either in its own PR.

Then ask the user: **report only**, or **apply the changes**. If items 5 or 6 have entries, ask at the same time whether each belongs in this change. Stop after the report if they choose report only, and offer to save it to a file. If no one can answer, stop at the report and say so.

### 5) Apply

Follow `references/apply-changes.md`. In short:

- Set `<min>` in the main file header, the bootstrap guard (keep the guard), `composer.json`, `config.platform`, static-analysis config and every other place that states the supported version. Never add a `readme.txt` `Requires PHP` line.
- Refresh `composer.lock` with Composer when `composer.json` changed or the lock's platform is below `<min>`.
- Set `testVersion` to `<min>-` with no upper bound. Make CI test every version from `<min>` to `<max>`.
- Fix own-code findings with the smallest change, and remove workarounds for PHP below `<min>`. No syntax modernisation or style churn.
- Never edit `vendor/`, prefixed copies or other bundled libraries. Update a shipped package only within its current constraint; a major bump is a maintainer decision.
- Follow the repo's changelog convention.

## Verification

1. **Re-run `scripts/check.sh`** before committing (it compares against `HEAD`; outside git, pass `--old-min`).
   - Own-code findings should be gone.
   - The lock should install on `<min>` and `<max>`, and `composer validate` should report it in sync. If `composer.json` is in the diff and `composer.lock` is tracked, `composer.lock` must be in the diff too.
   - The old-minimum list should hold only changelog history and advisory notes.
   - The WordPress-minimum list should hold only lines you listed in the summary as not being the plugin's minimum.
2. **Tests on `<min>` and `<max>`, runtime check on `<max>`:** follow `references/runtime-checks.md`.
   - Compare with the step 3 baseline.
   - A failure that was already there before your changes is pre-existing. Report it as such; don't fix it in this change.
   - If a run is not possible, report it as a **blocker** with the exact command. It is not an optional follow-up.
3. **Lint** with the repo's own PHPCS (`composer lint`, `composer phpcs` or `vendor/bin/phpcs`, whichever it uses), on the PHP version you pinned for the lint job: `docker run --rm -v "$PWD":/app -w /app php:<pin>-cli vendor/bin/phpcs <changed files>`. This proves the new pin works.
4. **Read the whole diff** (`git diff`). Every hunk must be a version change or a fix named in the summary:
   - Header edits change only the intended line; the alignment of neighbouring lines is unchanged.
   - No whitespace or formatting changes (`function()` to `function ()`, reflowed arrays).
   - No `Requires PHP` line added to `readme.txt`.
   - No `testVersion` with an upper bound.
5. **Hand back:**
   - A table of every check: PHPCompatibility own and third-party, `php -l` per version, Composer install on `<min>` and `<max>`, tests on each version (with the `Runtime: PHP x.y` PHPUnit printed), the runtime check, and lint. For each: the version it ran on and the result, or **not run** and why. Never claim a version that did not run.
   - The files you changed, and the decisions left to maintainers.
   - The changelog entry text, and the upgrade notice the release should add.
   - Optionally, a recommended permanent compatibility check (`references/runtime-checks.md`, "Permanent compatibility check"). Recommend only; don't add it in this change.
   - Don't commit, push or open a PR unless the user asks.
   - Tear down everything you started (wp-env, containers). Leave the cached PHPCompatibility install and the `php:X.Y-cli` images; later runs reuse them.

## Failure modes / debugging

- **A check prints `SKIPPED`:** it did not run (no Docker, no `composer`, an unreleased `<max>`). Report it as not run with the command to run; never as passed.
- **Third-party code wasn't scanned:** `composer.lock` exists but `vendor/` isn't installed. Run the project's `composer install` and re-run the script.
- **Composer install `FAILS` on the unchanged code:** pre-existing. Report it; the lock refresh in `references/apply-changes.md` usually fixes it.
- **`composer update --lock` can't resolve:** follow the escalation ladder in `references/apply-changes.md`. Never remove a package or run an unscoped `composer update`.
- **The repo's PHPCompatibility is 9.x:** its existing `testVersion` checks are blind to PHP 8.1+, so a clean CI run proves nothing for an 8.x range.
- **The runtime log is empty:** confirm the probe line reached the log before trusting it. Caches can also hide deprecations: compare only after a full stop and start of the environment.
- **A test fails after your changes:** run it on the unchanged code before calling it new.

## Escalation

- Lowering the minimum, or a `<min>` that loses security support within about six months: confirm with the user before going on.
- A shipped package needs a new major or is abandoned: report it as a maintainer decision with the evidence; don't change it.
- The lock can't be resolved by the steps in `references/apply-changes.md`: report a blocker with the Composer error.
- Tests or the runtime check can't run on `<min>` or `<max>`: report a blocker with the exact commands for a maintainer.
- A version mention or WordPress-minimum line is ambiguous: list it in the summary instead of guessing.
