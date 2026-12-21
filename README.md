# rsman

rsman is a desktop API client with a Rust backend and a Tauri window.

![Request and response](docs/screenshots/request-response.png)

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

Finder launches use the rsman application data directory. To open an existing project and its .pmlite/ files, pass its directory to the executable:

```sh
./target/release/rsman /path/to/project
```

## Daily use

1. Paste a Bash cURL command in the URL field or click Import cURL. Inspect headers, auth and body before sending. The importer handles common DevTools flags and quoted strings. It rejects unsupported options, shell expressions and file input. Windows CMD quoting and ANSI-C strings are unsupported. Export includes resolved credentials.
2. Edit query rows or the URL. Toggle rows to omit them. The Form option sends application/x-www-form-urlencoded. JSON bodies must parse after variable substitution.
3. Open Env to add environments and edit their key/value rows. Select an environment in the top bar. Use the braces button in the URL, params, headers, auth, or body to insert a variable such as {{baseUrl}} or {{token}} at the cursor. Substitution is literal. Supply correctly escaped values for JSON strings and pre-encode reserved characters in URL variables. Form fields are encoded automatically.
4. Save a named request in a collection or at the workspace root. Right-click a saved request or collection, or use its ellipsis button, to rename, move, duplicate, or delete it. Pin sticks an item to the top of its list, and Favorite collects it in the Favorites section at the top of the sidebar (or Pinned, for pinned items); both are stored as `pinned`/`favorite` on the item in collections.json. Duplicates start unpinned and unfavorited. Click a saved request, then Send. Save updates the original. The plus button creates a tab. Unsaved scratch tabs and their last response (up to 500 KB) reopen after a reload. Tabs opened from a saved request and the last 50 successful exchanges' request templates stay in memory only.
5. Click Import Postman. Choose a Postman Collection v2.1 JSON or Environment JSON export. Alternatively paste the full JSON and click Preview. Check the list and warnings, then click Import. Existing names get numeric suffixes. Request values are saved as entered. Disabled environment variables are omitted. Collection variables become a separate environment. Only one environment is active at a time, so combine any required values in Environments. Path parameters with missing values become {{name}} placeholders. Requests with unsupported auth or body modes are skipped. Scripts are never executed.
6. Read the response as Body, Table, Raw, Headers, Overview or Tests. Table appears for JSON. It shows an array of objects, or the main array inside an object such as `rows`, as a sortable grid with expandable nested values and 200-row paging.
7. Click Compare to read a second response next to the current one. Pick another open tab (live) or pin a snapshot of the current response. Highlight differences marks changed, added and removed JSON keys, with ↑ and ↓ to jump between changes. Below 1600 px wide the request pane hides while comparing, and ⌘↵ still sends.
8. Open Settings… from the rsman menu (⌘,) or the command palette to choose the theme, clear saved drafts, or install the `rsman-run` command.

Import Postman accepts collection v2.1 JSON, nested folders, inherited supported auth, raw and URL-encoded bodies, headers and query rows. Collection variables become a local environment. Check warnings for skipped features. Scripts, multipart, advanced authorization, dynamic variables and multi-level variable resolution are outside this build.

## Storage and privacy

Commit .pmlite/collections.json after reviewing it. This is one pretty-printed JSON tree. Values entered directly in URLs, bodies, headers or auth are stored verbatim. Use placeholders for secrets. The app stores environments unencrypted in .pmlite/local.json and creates .pmlite/.gitignore if absent. Verify local.json and *.tmp are ignored before committing. If rsman detects that collections changed on disk before saving, it asks you to reload. Reloading preserves the contents of open tabs as unsaved requests.

The desktop UI invokes Rust directly. Requests use reqwest with TLS verification, a 60-second timeout and a 16 MiB request and response limit. Redirects require a separate request.

## Tests and request chaining

In the request’s **Tests** tab, add status, JSON field or timing assertions. Use a JSON pointer such as `/data/0/id`. Leave the pointer blank to inspect the root value. Enter an expected JSON literal or plain text. Use the response’s **Tests** tab to inspect results.

Add a **Capture** with a JSON pointer or response header name. After passing checks and an accepted HTTP status (2xx or 3xx by default), the value is available as `{{name}}` in later requests. Captures override environment values for the current session and environment. They are never written to collection or environment files. Use **Clear captured variables** in the command palette to reset them.

Optional JavaScript is disabled by default. Enable it in the request’s Tests tab for the current session. The JavaScript editor includes syntax highlighting, line numbers, bracket matching, and indentation. Scripts run synchronously and can access the response but have no host network or filesystem APIs. For example:

```js
test("Returns an order", () => response.status === 200 && Boolean(response.json?.order?.id))
```

Use **⌘K** for the command palette. Type `@` to filter environments or `>` to filter actions. **⌘⇧E** opens the environment filter directly. **⌘L**, **⌘T**, **⌘S**, and **⌘Enter** focus the URL, open a new request, save, and send. **⌘W** closes the current tab, **⌘1**–**⌘9** jump to a tab, and **⌘B** toggles the sidebar. On Windows and Linux use Ctrl.

The theme button in the top bar cycles system, dark, and light themes. While a request is in flight, **Cancel** aborts it and the elapsed time counts up in the response header. Responses can be copied, saved to a file, or searched in place (**Ctrl+F**). The JSON body editor highlights syntax, validates as you type, and formats with **Format JSON**; Raw bodies get the same editor without highlighting. Deleting a row, variable, environment, or tab offers Undo in a toast.

## Collection runner and CI

Run saved requests in collection order with Node.js 22 or later. No rsman desktop process is required.

```sh
node cli/rsman.mjs --workspace . --env Staging --collection 'API / Smoke' --junit report.xml
# or: npm run rsman -- --workspace . --env Staging ...
```

In the desktop app, open Settings and click **Install rsman-run** (writes a launcher to `~/.local/bin`, or `%LOCALAPPDATA%\rsman\bin` on Windows; add that folder to PATH if needed, and Node.js 22+ must be installed). Reopen the terminal, then run `rsman-run --help`. From source, run `npm run install:cli` once from the repo (needs Node 22+), then call `rsman-run`. You can also install the `rsman-0.2.3.tgz` build artifact and call `rsman-run` with the same options. In CI, `--env-file` accepts a flat JSON object of variable overrides, so secrets can be injected without committing `.pmlite/local.json`. Use `--allow-scripts` to run optional JavaScript tests. When running from source, build their runtime first with `npm ci` and `npm run build:script`.

For AI agents and scripts, `--list --json` prints the saved requests (path, method, URL), and `--json` replaces the text output with one JSON document: `{ok, runs:[{path, ok, status, elapsed, results}]}`. Add `--include-body` for response headers and body; it is off by default because bodies can contain secrets. `--curl 'curl https://…'` sends one ad hoc request (checks and `--json` work the same, `--env` still resolves `{{vars}}`). Nothing needs the desktop UI.

The runner continues through failures and writes a JUnit report when requested. Exit codes are 0 for passing checks, 1 for request or check failures, and 2 for setup or usage errors. By default, HTTP 4xx and 5xx fail a request. Add an explicit status assertion to test an expected error response. The report includes check and capture names without listing captured values.

## Verification and releases

Run `npm test` from the repository root and `cargo test --manifest-path desktop/Cargo.toml` after building the script runtime. GitHub Actions builds the macOS DMG, Linux DEB and Windows installer. A version tag publishes the unsigned installers after all builds pass.
