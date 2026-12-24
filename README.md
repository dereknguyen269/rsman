# rsman

rsman is a lightweight, local-first desktop API client built with Rust and Tauri. Build, test and debug REST APIs with saved collections, environments, response tables and diffs, k6 load testing, and a Node.js collection runner for CI.

[**Download latest release**](https://github.com/dereknguyen269/rsman/releases/latest) · [Website](https://rsman.derekin.tech) · [Benchmarks](docs/benchmarks.md) · [Security policy](SECURITY.md)

## Install

1. Open the [latest release](https://github.com/dereknguyen269/rsman/releases/latest) and select the installer for your platform.
2. **macOS (Apple Silicon):** download the `aarch64.dmg`, open it and drag rsman to Applications. The current release is ad-hoc signed, not notarized. macOS may block it initially; inspect the download and use System Settings → Privacy & Security → Open Anyway only if you trust the source. Intel Mac users can build from source; an Intel DMG is not published yet.
3. **Windows (x64):** run the `x64-setup.exe`. The installer is unsigned; Windows may display a publisher warning. Verify the file comes from the official repository.
4. **Debian/Ubuntu (amd64):** download the `amd64.deb` and install it with `sudo apt install ./rsman_*_amd64.deb` from the download directory.
5. **CLI (any supported Node.js 22+ platform):** download the matching `rsman-*.tgz` and run `npm install -g ./rsman-*.tgz`, then `rsman-run --help`.

If installation fails, report the exact release, architecture and error message in [GitHub Issues](https://github.com/dereknguyen269/rsman/issues). For reproducible installer sizes, see [benchmarks](docs/benchmarks.md). Features described below refer to this source branch; the latest published binary may lag the changes.

![rsman v0.2.6 Christmas title bar in dark theme, showing saved requests and a JSON response](docs/screenshots/christmas-dark.png)

*Christmas theme in v0.2.6 — captured from the app UI with demo API data in Chromium. [Standard workspace screenshot](docs/screenshots/request-response.png).*

| Table view for JSON lists | Compare two responses |
| --- | --- |
| ![Response as a sortable table](docs/screenshots/response-table.png) | ![Side-by-side diff of two responses](docs/screenshots/compare-diff.png) |

| Load test with k6 |
| --- |
| ![k6 load test results](docs/screenshots/load-test.png) |

## Build on macOS

Install the Xcode Command Line Tools, Node.js 22+ and the stable Rust toolchain. From the repository root run:

```sh
npm ci
npm run build:script
cargo install tauri-cli --version "^2" --locked
cd desktop
cargo tauri build --bundles app,dmg
```

Open rsman.app from desktop/target/release/bundle/macos or use the DMG in desktop/target/release/bundle/dmg. The build follows the active Rust toolchain architecture, so an Apple Silicon Mac builds for ARM64 by default.

Finder launches the last selected workspace (the local app-data workspace on first launch). Use the workspace switcher next to the logo or command palette to open a project folder, or pass its directory to the executable:

```sh
./target/release/rsman /path/to/project
```

## Daily use

1. Paste a Bash cURL command in the URL field or click Import cURL. Inspect headers, auth and body before sending. The importer handles common DevTools flags and quoted strings. It accepts `--location` but does not follow redirects. It rejects unsupported options, shell expressions and file input. Windows CMD quoting and ANSI-C strings are unsupported. cURL export redacts recognized credentials and environment values; treat it as a template and review before sharing.
2. Edit query rows or the URL. Toggle rows to omit them. The Form option sends application/x-www-form-urlencoded. Multipart sends text fields and user-selected binary files with an automatically generated boundary (16 MiB total request limit). File contents are session-only; select files again after reopening. JSON bodies must parse after variable substitution.
3. Open Env to add environments and edit their key/value rows. Select an environment in the top bar. Use the braces button in the URL, params, headers, auth, or body to insert a variable such as {{baseUrl}} or {{token}} at the cursor. Inside a string in a JSON body, values are escaped automatically, so enter them unescaped (see [Upgrading](#upgrading)). Everywhere else substitution is literal: outside a JSON string the value must be valid JSON, and you must pre-encode reserved characters in URL variables. Form fields are encoded automatically.
4. Save a named request in a collection or at the workspace root. Right-click a saved request or collection, or use its ellipsis button, to rename, move, duplicate, or delete it. Pin sticks an item to the top of its list, and Favorite collects it in the Favorites section at the top of the sidebar (or Pinned, for pinned items); both are stored as `pinned`/`favorite` on the item in collections.json. Duplicates start unpinned and unfavorited. Click a saved request, then Send. Save updates the original. The plus button creates a tab. Unsaved scratch tabs reopen with recognized credentials redacted; response bodies, raw request bodies, script source and file bytes are not persisted. Clean saved tabs are restored by unique collection path; edited tabs restore only safe draft fields. Each workspace keeps its own session. The last 50 successful exchanges and all response bodies stay in memory only.
5. Click Import collection. Choose a Postman Collection v2.1 JSON or Environment JSON export. Alternatively paste the full JSON and click Preview. Check the list and warnings, then click Import. Existing names get numeric suffixes. Recognized literal credentials are redacted; replace redacted fields with environment references before sending. Disabled environment variables are omitted. Collection variables become a separate environment. Only one environment is active at a time, so combine any required values in Environments. Path parameters with missing values become {{name}} placeholders. Requests with unsupported auth or body modes are skipped. Scripts are never executed.
6. Read the response as Body, Table, Raw, Headers, Overview or Tests. Table appears for JSON. It shows an array of objects, or the main array inside an object such as `rows`, as a sortable grid with expandable nested values and 200-row paging.
7. Click Compare to read a second response next to the current one. Pick another open tab (live) or pin a snapshot of the current response. Highlight differences marks changed, added and removed JSON keys, with ↑ and ↓ to jump between changes. When the actual editor area is narrow, the request pane hides while comparing; use Request/Response focus modes to switch.
8. Open Settings… from the rsman menu (⌘,) or the command palette to choose the theme, clear saved drafts, or install the `rsman-run` command.

**Large collection libraries:** The sidebar toolbar (New request, search, collection controls) and Import from Postman stay visible while only the list scrolls. Search by request name, collection path, HTTP method or URL; matching folders open temporarily without changing your saved expansion state. Use the controls to expand/collapse all folders or reveal the current saved request. Folder counts show descendant requests; very large results load in pages. Drag the divider (double-click to reset) to resize; the width and folder expansion state are remembered locally. The search query and request URLs are not saved as sidebar preferences. Clearing a temporary search restores your previous list position; saving or moving a request reveals its folder. Use arrow keys to navigate the visible tree. The current folder is shown above the list.

**Adaptive editor:** Auto adjusts the request/response split to the available space after sidebar resizing. Request and Response focus modes give one pane the full workspace; Compare adapts to the same available width. The command palette and load test request selector search the entire library but render at most 100 matches per page. All matching / None matching in Load Test operate across pages, while the selected count includes hidden matches.

Postman import accepts collection v2.1 JSON, nested folders, inherited supported auth, raw, URL-encoded and multipart bodies, headers and query rows. Imported multipart file fields require selecting files locally. Collection variables become a local environment. Check warnings for skipped features. Scripts, advanced authorization, dynamic variables and multi-level variable resolution are outside this build.

### Project workspaces and sessions
Use **Workspaces** in the title bar or command palette, then **Open folder…**. The native directory picker registers that project without moving its files; its collections and encrypted vault remain in the project's `.pmlite/` folder. Switching reloads only the webview, not the desktop process. The local workspace remains available. The last selected project is remembered. Workspaces keep separate sessions, collection expansion, environment selection and load-test history. Switching is blocked while requests or a run are active. Clean tabs are restored from the latest saved request; deleted/ambiguous paths are skipped. Unsaved tabs restore only redacted draft fields, so save raw bodies, scripts and other changes you need before switching. Existing local-workspace draft settings migrate on first use.

### OpenAPI import
Use **Import collection** to choose or paste OpenAPI 3.0/3.1 or Swagger 2.0 JSON/YAML. Preview generated requests grouped by tag, then confirm. Supported operations include path/query/header parameters, JSON/form/multipart templates, and Bearer/Basic/API-key auth placeholders. Define referenced variables (such as `{{baseUrl}}` or `{{token}}`) in an environment, configure OAuth manually, and review parameter serialization and body templates before sending. Only local references are resolved; remote refs, examples and executable content are not fetched or imported. The first server is used; relative URLs require `baseUrl`. Generated bodies are schema-based starting points, not guaranteed valid examples.

### Visual collection runner
Open **Run** in the left rail. Choose a collection or the entire workspace, decide whether to stop on failure, and optionally enable JavaScript tests for this run. Confirm before executing; requests run sequentially with the current environment snapshot and isolated temporary captured variables. The run can be stopped. Results contain HTTP status, elapsed time and test outcomes, with pagination and JSON report export. Response bodies, actual assertion values, dynamic script names, and captured values are never exported. Use the request editor to inspect a failed request in detail.

### Holiday effects

Selected celebrations add festive title-bar decorations and a brief animation, using your device’s local date. Christmas (Dec 20–26), New Year (Dec 30–Jan 2), Vietnamese Tết (two days before Lunar New Year through four days after, calendar dates through 2031), Valentine’s Day, April 29–May 2, Vietnam National Day (Sep 1–3), and Halloween (Oct 30–31). These are decorative windows, not official holiday leave schedules.

Open **Settings → Holiday effects** to turn them off or preview any celebration. Reduced motion disables animation automatically. The effects run locally, never cover the request/response panes, and stop after a few seconds. Christmas features a mini tree, colorful string lights and more visible snowfall. The static decorations stay throughout the entire window; a brief animation plays on launch or when the app crosses into a new holiday date.

![rsman v0.2.6 Christmas title bar in light theme, showing exact large JSON IDs in table view](docs/screenshots/christmas-light.png)

*Light theme with the same festive decorations and demo data. No real API credentials or customer data are shown.*

## Upgrading

**Variables in JSON bodies are now escaped (change after v0.2.3).** Earlier versions inserted values as they were, so a value used inside a JSON string had to be escaped by hand. rsman, the CLI and load tests now escape it for you. If you escaped values yourself, remove the extra backslashes or they will be sent literally.

| Body | You want to send | Value before | Value now |
| --- | --- | --- | --- |
| `{"note":"{{note}}"}` | `say "hi"` | `say \"hi\"` | `say "hi"` |
| `{"path":"{{path}}"}` | `C:\temp` | `C:\\temp` | `C:\temp` |

A value can no longer add fields by closing the string it is in. To insert a number, object or array, put the variable outside quotes, for example `{"order":{{orderJson}}}`; that value is still inserted as it is and must be valid JSON. Values without quotes, backslashes or control characters are unaffected, and so are Raw, form and multipart bodies, URLs and headers.

This applies to environments, `--env-file` values and captured variables.

## Storage and privacy

Commit `.pmlite/collections.json` only after reviewing it. It contains shareable request templates, not encrypted secrets. Use `{{name}}` references instead of inline credentials; newly saved templates and imports redact recognized sensitive fields. Existing files and Git history are not scrubbed automatically.

Environment values are stored in an authenticated encrypted vault in `.pmlite/local.json`. On first use or upgrade from an existing plaintext environment file, choose a unique passphrase (at least 12 characters). On restart, unlock the vault; it stays unlocked for the session. If you cancel migration, your existing plaintext file is left untouched. No password recovery is available. Keep `local.json` and `*.tmp` ignored; rotate credentials if legacy data or backups were exposed. The CLI can unlock it using the `RSMAN_VAULT_PASSWORD` environment variable, or use `--env-file` with a CI-provided file instead.

Safe cURL, response and CLI report exports redact recognized credentials and JSON fields; raw text response bodies are omitted. Saving a binary response writes its original bytes, which cannot be redacted, so rsman asks first. This is best-effort redaction, not data-loss prevention. Always review output, especially custom field names, scripts and URLs. See [SECURITY.md](SECURITY.md) for the threat model and reporting instructions.

If rsman detects that collections changed on disk before saving, it asks you to reload. Reloading preserves the contents of open tabs as unsaved requests.

The desktop UI invokes Rust directly. Requests use reqwest with TLS verification, a 60-second timeout and a 16 MiB request and response limit. Redirects require a separate request.

## Tests and request chaining

In the request’s **Tests** tab, add status, JSON field or timing assertions. Use a JSON pointer such as `/data/0/id`. Leave the pointer blank to inspect the root value. Enter an expected JSON literal or plain text. Use the response’s **Tests** tab to inspect results.

Add a **Capture** with a JSON pointer or response header name. After passing checks and an accepted HTTP status (2xx or 3xx by default), the value is available as `{{name}}` in later requests. Captures override environment values for the current session and environment. They are never written to collection or environment files. Use **Clear captured variables** in the command palette to reset them.

Optional JavaScript is disabled by default. Enable it in the request’s Tests tab for the current session. The JavaScript editor includes syntax highlighting, line numbers, bracket matching, and indentation. Scripts run synchronously and can access the response but have no host network or filesystem APIs. For example:

```js
test("Returns an order", () => response.status === 200 && Boolean(response.json?.order?.id))
```

Use **⌘K** for the command palette. Type `@` to filter environments or `>` to filter actions. **⌘⇧E** opens the environment filter directly. **⌘⇧F** focuses the collection search. **⌘L**, **⌘T**, **⌘S**, and **⌘Enter** focus the URL, open a new request, save, and send. **⌘W** closes the current tab, **⌘1**–**⌘9** jump to a tab, and **⌘B** toggles the sidebar. On Windows and Linux use Ctrl.

The theme button in the top bar cycles system, dark, and light themes. While a request is in flight, **Cancel** aborts it and the elapsed time counts up in the response header. Redacted JSON responses can be copied or saved to a file. Binary responses such as images, PDFs and archives are saved unmodified after you confirm, with an extension chosen from Content-Type; other text responses are not saved. Any response can be searched in place (**Ctrl+F**). The JSON body editor highlights syntax, validates as you type, and formats with **Format JSON**; Raw bodies get the same editor without highlighting. Deleting a row, variable, environment, or tab offers Undo in a toast.

## Collection runner and CI

Run saved requests in collection order with Node.js 22 or later. No rsman desktop process is required.

```sh
node cli/rsman.mjs --workspace . --env Staging --collection 'API / Smoke' --junit report.xml
# or: npm run rsman -- --workspace . --env Staging ...
```

In the desktop app, open Settings and click **Install rsman-run** (writes a launcher to `~/.local/bin`, or `%LOCALAPPDATA%\rsman\bin` on Windows; add that folder to PATH if needed, and Node.js 22+ must be installed). Reopen the terminal, then run `rsman-run --help`. From source, run `npm run install:cli` once from the repo (needs Node 22+), then call `rsman-run`. You can also install the `rsman-<version>.tgz` build artifact and call `rsman-run` with the same options. In CI, `--env-file` accepts a flat JSON object of variable overrides, so secrets can be injected without committing `.pmlite/local.json`. Use `--allow-scripts` to run optional JavaScript tests. When running from source, build their runtime first with `npm ci` and `npm run build:script`.

For AI agents and scripts, `--list --json` prints the saved requests (path, method, URL), and `--json` replaces the text output with one JSON document: `{ok, runs:[{path, ok, status, elapsed, results}]}`. Add `--include-body` for redacted response headers and JSON body. It is off by default because responses can contain secrets; non-JSON bodies are omitted. `--curl 'curl https://…'` sends one ad hoc request (checks and `--json` work the same, `--env` still resolves `{{vars}}`). Nothing needs the desktop UI.

The runner continues through failures and writes a JUnit report when requested. Exit codes are 0 for passing checks, 1 for request or check failures, and 2 for setup or usage errors. By default, HTTP 4xx and 5xx fail a request. Add an explicit status assertion to test an expected error response. The report includes check and capture names without listing captured values.

## Load testing

Install k6 using the in-app setup or the official installer. Limits apply per selected request when running parallel scenarios: p95 is strictly below its limit; error rate is at most its configured percentage (including 0%). A completed run with crossed thresholds is a failure; process errors are not successful runs. Multipart requests are supported in the desktop request editor, not in k6 load tests.

## License

MIT — see [LICENSE](LICENSE). Third-party dependencies retain their own licenses.

## Verification and releases

Run `npm test` and `npm run bench` from the repository root and `cargo test --manifest-path desktop/Cargo.toml` after building the script runtime. The optional browser sidebar smoke test (`python scripts/test-sidebar-browser.py`, with Python Playwright and Chromium installed) runs the real frontend with a synthetic 12,791-request workspace; see its docstring for setup. PR verification runs the frontend/browser and macOS native tests; main/tag builds produce the macOS DMG, Linux DEB and Windows installer. A version tag publishes the unsigned installers after all builds pass.
