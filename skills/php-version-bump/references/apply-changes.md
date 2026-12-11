# Applying the bump

Keep the diff to the version bump and the fixes it needs. Every hunk should be a version change or a fix named in the summary.

## Declarations and configuration

- **Main file `Requires PHP`** (a theme's `style.css`): set to `<min>`. If the script reports `MISSING`, add the line to the header block, matching the block's alignment, and leave every other header line byte-for-byte as it was. Also update the bootstrap guard to `<min>`: the function that returns the minimum, or the literal in `version_compare( PHP_VERSION, … )`. **Keep the guard.** It protects sites still on an older PHP.
- **`readme.txt` `Requires PHP`:** if the line exists, set it to `<min>`. **Never add one.** Core's activation check reads only the main file header (`validate_plugin_requirements()` in `wp-admin/includes/plugin.php`), so a second copy only drifts.
- **Every other place that states the supported PHP version.** Work through the script's "Remaining mentions of the old minimum" list, which covers every tracked text file, and update each hit that states the supported version:
  - README and docs, including a separate docs site folder
  - Playground or other blueprints (`preferredVersions.php` in `blueprint*.json`)
  - release or build Composer files (for example `bin/composer-release.json`)
  - comments that describe the old minimum

  Leave changelog history and advisory notes alone. If a hit is unclear, list it in the summary instead of guessing.
- **WordPress-minimum drift:** where a line the script lists states the plugin's WordPress minimum and disagrees with the header's `Requires at least` (or `readme.txt`'s, when the header has none), set it to that value. Typical places: the guard's WordPress check, phpcs `minimum_supported_wp_version`, README and docs requirements, and the plugin `Description`. A line about something else (a feature that needs a newer WordPress) is not drift: list it in the summary instead. Never change the header itself. List the changes as their own item in the summary.
- **`composer.json` `require.php`:** raise the lower bound to `<min>` in the existing style (`>=7.4` becomes `>=<min>`; `^7.4 || ^8.0` becomes `^<min>`). Don't add an upper bound. If it is absent, add `">=<min>"` only when the project has runtime `require` packages; otherwise list adding it as optional in the summary.
- **`config.platform.php`:** if set, change it to `<min>` in the same format. If it's absent, leave it absent, unless the install check on `<min>` fails because the lock was resolved on a newer PHP.
- **Dependencies held back for the old minimum:** an exact pin, or an `audit.ignore` entry, whose stated reason is the old PHP version. Move the package to the newest release in its current major that resolves on `<min>` (`composer require <pkg>:<version> --with-dependencies`; add `--dev` for a `require-dev` package), and drop the ignores that existed only for it. A new major stays a maintainer decision (see [Third-party code](#third-party-code)). A runtime package change means the tests must pass on the new lock.
- **`composer.lock`:** if it is tracked and `composer.json` changed (other than `scripts`), the lock is part of this change. Also refresh it when `composer validate` says it is out of date, or when its `platform`/`platform-overrides` php is below `<min>`. Never hand back a stale lock as a "maintainer decision".
  - **How:** with Composer, never by hand: `composer update --lock --no-interaction`. Then `git diff composer.lock` should only touch `content-hash`, `platform`, `platform-overrides` and possibly `plugin-api-version`. Use Composer 2.8 or newer to avoid a `plugin-api-version` downgrade.
  - **If `--lock` cannot resolve,** read the error for the package that blocks it, then try these in order:
    1. **Update only the packages the error names,** transitive ones included (a locked dev branch such as `dev-master` or `9.6.x-dev` that has moved on): `composer update <pkg> <pkg> --with-dependencies`. Read the `Upgrading` lines. If a package jumps a major (a test framework allowed only through a loose transitive constraint, for example), hold it at its current major and run the same command again with `--with <pkg>:^<current>` (such as `--with phpunit/phpunit:^9.6`).
    2. **A `dev-*` branch constraint in `composer.json`** (`dev-master`, `dev-develop`, `dev-trunk`) that no longer resolves: change it to the newest tagged release that resolves (`composer show -a <pkg>`), then update that package as in rung 1.
    3. **Never remove a package** from `require` or `require-dev` to make the lock resolve, and don't run an unscoped `composer update` or `-W` on everything: that moves unrelated majors.

    List every package that moved, with old and new versions, and run lint and tests on the new lock. Only when none of these resolves, report a blocker with the error.
- **PHPCompatibility 10 in the repo:** if `require-dev` already has `phpcompatibility/php-compatibility` 10 (often `"dev-develop as 9.99.99"`), keep it. If it no longer installs next to the repo's PHPCS major, pin a 10.x release whose `require` still allows that major. Check with `composer show -a phpcompatibility/php-compatibility <version>`: `10.0.0-alpha2` allows PHPCS 3 and 4; `10.0.0-alpha3` needs PHPCS 4. Write it as `"<version> as 9.99.99"`. If the repo is on 9.x only, suggest the same pin in the report; don't add it unasked.
- **`testVersion`:** in phpcs config, composer scripts and workflow `run:` lines, set it to `<min>-`. Never add an upper bound; if one is there, remove it unless a comment explains why it's needed. Leave a separate low `testVersion` (such as `5.6-`) on the main file alone: it keeps the bootstrap guard parseable on old PHP.
- **Static analysis:** PHPStan `phpVersion` (`80200` form, or its `min`/`max` object) and Psalm `phpVersion`. Remove stub and scan files that only polyfill functions native in `<min>` (for example `str_contains` stubs), and comments about an old `config.platform`. Run the analyser afterwards to prove they weren't needed.
- **CI:**
  - Test matrices list every version from `<min>` to `<max>`. Drop versions below `<min>`.
  - Released versions are normal, required entries, not "experimental" and not `continue-on-error`.
  - Single `php-version` pins in lint, build, docs and release jobs go up to at least `<min>`. Keep a lint job on a version the repo's PHPCS/WPCS can run on.
  - Apply the same to WP × PHP combination lists, E2E PHP variants, and `.wp-env.json` `phpVersion` when it is below `<min>`.

## Own code

- **PHPCompatibility and `php -l` findings:** fix each with the smallest change.
- **`setAccessible()`:** remove the calls. They have been a no-op since 8.1 and are deprecated in 8.5. If `<min>` is below 8.1, guard them with `PHP_VERSION_ID < 80100` instead.
- **Workarounds for PHP below `<min>`:** remove them wherever they are, tests and test helpers included. Removing them is part of the bump, not optional refactoring.
  - Polyfills of functions native in `<min>`, with their `require`s and polyfill packages (`symfony/polyfill-php80` and similar).
  - Branches on PHP version checks below `<min>`.
  - Fallbacks for an older PHP's behaviour that have no version check, such as converting an old output format. A comment like "PHP 7.4 does X" usually marks them, and the old-minimum list finds that comment. Prove the fallback can't run on `<min>` (run it there) before deleting it, and delete its helpers and comments with it.
  - Leave WordPress version checks (`$wp_version`, `get_bloginfo( 'version' )`) alone.
  - Comments that explain avoiding a language feature `<min>` now has (trait constants, enums) are suggestions for the summary, not edits.
- **Name collisions:** a global, unguarded function named like one PHP adds by `<max>` is a fatal redeclaration. Rename it or guard it.
- **Runtime findings:** dynamic properties, `null` passed to internal functions, and similar. Declare the property, or cast or default the value.
- **Nothing else:**
  - No syntax modernisation: constructor promotion, `match`, typed properties, `readonly`, new parameter types on public methods or hook callbacks.
  - No `phpcbf` or style churn.
  - No unrelated cleanup.

  List worthwhile modernisations as suggestions in the summary instead.

## Third-party code

- **Never edit `vendor/`, `vendor-prefixed/`, `vendor_prefixed/` or any other bundled library**, whatever folder it lives in.
- **Fix within the current constraint:** if a newer release inside the constraint fixes a shipped package, run `composer update <pkg> --with-dependencies` (and the repo's prefixing script, if it has one). Name the package in the summary.
- **Major bump or abandoned package:** report it as a maintainer decision with the evidence (finding counts on `<max>`, the last release date). Don't change it.
- **`require-dev` packages** only affect CI, so they're lower priority. Report them if they stop the tests running on `<max>`.

## Changelog

Follow the repo's own convention. Look at recent merged changes, `CONTRIBUTING.md` and the PR template to see whether entries go into `CHANGELOG.md` or the `readme.txt` changelog with each change, or are assembled at release time. If it's unclear, don't edit them; put the entry text in the summary instead.

Either way, say that the release should add an upgrade notice (`readme.txt` `== Upgrade Notice ==`) for the new minimum.

The entry claims only what you verified. A change that silences a deprecation says "avoid the deprecation notice", not "fix broken output", unless you reproduced the bug before the change and saw it gone after.
