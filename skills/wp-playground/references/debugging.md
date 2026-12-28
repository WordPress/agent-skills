## Debugging WordPress Playground

- Start CLI with Xdebug: `server --auto-mount --xdebug`. Plain `--xdebug` only enables the Xdebug extension, prints the WordPress HTTP URL (plus `.playground-xdebug-root` on PHP 8.5+), and does not print debugger host, port, or IDE key. For debugger connection details and IDE setup, pass `--xdebug --experimental-unsafe-ide-integration=vscode|phpstorm` from a folder that already has `.vscode/` or `.idea/` (without `--xdebug`, Xdebug is not loaded; without that folder, the CLI stops with `Error: Could not configure Xdebug`; note this flag also edits your IDE configuration files), pass `--xdebug --experimental-devtools` for the Chrome DevTools bridge (`127.0.0.1:9229` CDP listens immediately, while `127.0.0.1:9003` DBGp starts only after DevTools connects), or follow the [Playground Xdebug docs](https://developer.wordpress.org/playground/developers/xdebug/xdebug-getting-started/) and `npx @wp-playground/cli@latest server --help`.
- If breakpoints are not hit, confirm:
  - IDE listens on Xdebug's debugger port (`9003` by default), not the WordPress HTTP server port printed by the CLI.
  - Path mappings include the mounted VFS path used by Playground (and `.playground-xdebug-root` when created by the CLI).
- For slow or stuck runs:
  - Add `--verbosity=debug` to see step-level logs.
  - Use `--debug` to print the PHP error log when boot fails.
  - Adjust request workers with `--workers=<n|auto>`; use `--workers=1` to isolate worker-related behavior.
- For mount issues:
  - Prefer absolute paths in `--mount`.
  - Use `--mount-before-install` when installer steps need files present early.
- To inspect runtime state:
  - Open the Playground browser console; the Service Worker logs network/FS events.
  - Use the “Terminal” tab (if available) to run WP-CLI inside the instance.
