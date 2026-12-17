# RESTman

RESTman is a desktop API client with a Rust backend and a Tauri window.

## Build on macOS

Install the Xcode Command Line Tools and the stable Rust toolchain. From the repository root run:

```sh
cargo install tauri-cli --version "^2" --locked
cd desktop
cargo tauri build --bundles app,dmg
```

Open RESTman.app from desktop/target/release/bundle/macos or use the DMG in desktop/target/release/bundle/dmg. The build follows the active Rust toolchain architecture, so an Apple Silicon Mac builds for ARM64 by default.

Finder launches use the RESTman application data directory. To open an existing project and its .pmlite/ files, pass its directory to the executable:

```sh
./target/release/restman /path/to/project
```

## Daily use

1. Paste a Bash cURL command in the URL field or click Import cURL. Inspect headers, auth and body before sending. The importer handles common DevTools flags and quoted strings. It rejects unsupported options, shell expressions and file input. Windows CMD quoting and ANSI-C strings are unsupported. Export includes resolved credentials.
2. Edit query rows or the URL. Toggle rows to omit them. The Form option sends application/x-www-form-urlencoded. JSON bodies must parse after variable substitution.
3. Open Env to add environments and edit their key/value rows. Select an environment in the top bar. Use the braces button in the URL, params, headers, auth, or body to insert a variable such as {{baseUrl}} or {{token}} at the cursor. Substitution is literal. Supply correctly escaped values for JSON strings and pre-encode reserved characters in URL variables. Form fields are encoded automatically.
4. Save a named request in a collection or at the workspace root. Right-click a saved request or collection, or use its ellipsis button, to rename, move, duplicate, or delete it. Click a saved request, then Send. Save updates the original. The plus button creates a tab. Tabs and the last 50 successful exchanges' request templates stay in memory until reload.
5. Click Import Postman. Choose a Postman Collection v2.1 JSON or Environment JSON export. Alternatively paste the full JSON and click Preview. Check the list and warnings, then click Import. Existing names get numeric suffixes. Request values are saved as entered. Disabled environment variables are omitted. Collection variables become a separate environment. Only one environment is active at a time, so combine any required values in Environments. Path parameters with missing values become {{name}} placeholders. Requests with unsupported auth or body modes are skipped. Scripts are never executed.

Import Postman accepts collection v2.1 JSON, nested folders, inherited supported auth, raw and URL-encoded bodies, headers and query rows. Collection variables become a local environment. Check warnings for skipped features. Scripts, multipart, advanced authorization, dynamic variables and multi-level variable resolution are outside this build.

## Storage and privacy

Commit .pmlite/collections.json after reviewing it. This is one pretty-printed JSON tree. Values entered directly in URLs, bodies, headers or auth are stored verbatim. Use placeholders for secrets. The app stores environments unencrypted in .pmlite/local.json and creates .pmlite/.gitignore if absent. Verify local.json and *.tmp are ignored before committing. If RESTman detects that collections changed on disk before saving, it asks you to reload. Reloading preserves the contents of open tabs as unsaved requests.

The desktop UI invokes Rust directly. Requests use reqwest with TLS verification, a 60-second timeout and a 16 MiB request and response limit. Redirects require a separate request.

## Verification and releases

Run node --test test.mjs from the repository root and cargo test --manifest-path desktop/Cargo.toml. GitHub Actions builds the macOS DMG, Linux DEB and Windows installer. A version tag publishes the unsigned installers after all builds pass.
