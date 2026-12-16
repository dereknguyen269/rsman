# RESTman

Run ./restman from your project folder (on Windows use .\restman.exe). Keep the terminal open. The executable opens your default browser. With --no-open, copy the printed session URL manually. Keep this URL private. Stop the process with Ctrl+C. Use a trusted project folder and one process per folder.

RESTman keeps the existing .pmlite/ workspace directory so saved collections and environments carry over.

## Daily use

1. Paste a Bash cURL command in the URL field or click Import cURL. Inspect headers, auth and body before sending. The importer handles common DevTools flags and quoted strings. It rejects unsupported options, shell expressions and file input. Windows CMD quoting and ANSI-C strings are unsupported. Export includes resolved credentials.
2. Edit query rows or the URL. Toggle rows to omit them. The Form option sends application/x-www-form-urlencoded. JSON bodies must parse after variable substitution.
3. Open Environments and edit the named JSON objects. Select an environment and use {{baseUrl}} in the URL or {{token}} in Bearer auth. Substitution is literal. Supply correctly escaped values for JSON strings and pre-encode reserved characters in URL variables. Form fields are encoded automatically.
4. Save as a named request under a slash-separated folder path. Click a saved request, then Send. Save updates the original. The plus button creates a tab. Tabs and the last 50 successful exchanges' request templates stay in memory until reload.
5. Click Import Postman. Choose a Postman Collection v2.1 JSON or Environment JSON export. Alternatively paste the full JSON and click Preview. Check the list and warnings, then click Import. Existing names get numeric suffixes. Request values are saved as entered. Disabled environment variables are omitted. Collection variables become a separate environment. Only one environment is active at a time, so combine any required values in Environments. Path parameters with missing values become {{name}} placeholders. Requests with unsupported auth or body modes are skipped. Scripts are never executed.

Import Postman accepts collection v2.1 JSON, nested folders, inherited supported auth, raw and URL-encoded bodies, headers and query rows. Collection variables become a local environment. Check warnings for skipped features. Scripts, multipart, advanced authorization, dynamic variables and multi-level variable resolution are outside this build.

## Storage and privacy

Commit .pmlite/collections.json after reviewing it. This is one pretty-printed JSON tree. Values entered directly in URLs, bodies, headers or auth are stored verbatim. Use placeholders for secrets. The app stores environments unencrypted in .pmlite/local.json and creates .pmlite/.gitignore if absent. Verify local.json and *.tmp are ignored before committing. Avoid simultaneous editing or external changes while running. Reload to read external edits.

The relay binds to a random IPv4 loopback port and checks the host, origin and a per-launch key. Requests use libcurl with TLS verification, no automatic redirects, a 60-second timeout and a 16 MiB limit each for request payload and response including headers. Responses display as text. System proxy settings may apply. No cloud storage.

## Build and verify

Linux needs a C++17 compiler, Python 3, strip and libcurl development headers (Debian package libcurl4-openssl-dev). macOS uses Xcode command line tools and Python 3. Run sh build.sh. The executable dynamically links system libcurl. For Windows see the MSVC and vcpkg steps in .github/workflows/release.yml. Run python embed.py before configuring CMake on Windows.

Run node --test test.mjs with Node 20+ and python3 smoke.py ./restman. Add --ui after the executable path with Python Playwright and Chromium installed. The smoke test uses disposable data and a local echo server. Startup measures process launch through the first HTML response. RSS excludes the browser. A true cold-cache test and time to interactive require separate measurement.

GitHub Actions builds on main pushes, manual dispatch or version tags. A v-prefixed tag publishes archives after all builds pass. The workflow targets Linux x64, the current macos-latest runner architecture and Windows x64. Artifacts are unsigned.
