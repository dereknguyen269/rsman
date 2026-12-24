# Reproducible benchmarks

## CLI loopback benchmark

From the repository root with Node.js 22+:

```sh
npm ci
npm run bench
```

The script starts a local HTTP server on an ephemeral loopback port. It returns a fixed JSON fixture of 100 records. No external request, credentials or services are needed. It warms up with five separate CLI invocations and ten in-process requests. It then measures 30 sequential end-to-end CLI process invocations (spawn, request, parse, report, exit) and 100 sequential in-process HTTP requests using the runner's elapsed time.

Sample run on 2026-12-21, Linux x64, kernel 6.18.64, Node v24.24.0, Intel Xeon Platinum 8573C (9 logical CPUs exposed, 9.7 GiB RAM; shared virtualized environment):

| Measurement | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| CLI process invocation + HTTP + report | 30 | 118.611 ms | 171.359 ms |
| In-process HTTP elapsed | 100 | 1 ms | 2 ms |

The HTTP elapsed metric is rounded to whole milliseconds by the existing runner. These are local sample results, not desktop launch time or memory use, not a guarantee, and not a comparison with another API client. Rerun on your own hardware; record OS, Node version, CPU, build revision, warm-ups and sample count.

## Published installer size (v0.2.3)

On 2026-12-21 the public GitHub release listed the following bytes, and all four direct asset URLs returned HTTP 200 with matching byte counts.

| Artifact | Bytes |
| --- | ---: |
| Apple Silicon DMG | 3,663,550 |
| Debian amd64 package | 3,572,730 |
| Windows x64 installer | 2,892,022 |
| Node CLI tarball | 299,000 |

These are compressed installer/archive sizes, not installed app size. They do not measure the new development branch. Download the latest release from [GitHub](https://github.com/dereknguyen269/rsman/releases/latest).

## Desktop measurements to collect before claiming performance

Use a clean install on each supported OS; report the exact release, machine, OS, and method. Distinguish compressed installer size, installed footprint, cold/warm startup and idle/peak memory (include WebView processes). Run comparable request workloads against the same loopback fixture. Do not compare a compressed DMG against another app's installed footprint.


## Package optimization (v0.3.0)

The desktop WebView still embeds the same audited QuickJS JavaScript engine. The separate CLI resource now stores a Brotli-compressed copy, decoded only when optional tests are enabled. The build stages minified UI assets for Tauri in `ui-dist/`; source files, fonts, icons and license notices are unchanged. The packaged Node CLI also uses the compressed runtime. No network download is needed.

Local pre-packaging measurement at the same v0.3 source revision (2026-12-24):

| Measurement | Before | After |
| --- | ---: | ---: |
| Desktop UI asset input | 2,107,292 B | 2,025,506 B |
| Separate CLI runtime resource | 872,081 B | 231,000 B |
| Node CLI archive (npm pack) | 310,829 B | 265,872 B |
| Node CLI unpacked package | 965,743 B | 325,609 B |

The desktop asset input plus CLI-runtime change saves 719,430 bytes after adding the CLI license resource. Tauri compresses embedded assets and the DMG has its own compression, so this is **not** an installed app or DMG size measurement. The CLI archive/unpacked measurements are actual npm package sizes, not desktop sizes.

The **Packaging size benchmark** workflow builds the unoptimized and optimized revisions on the same Apple Silicon runner and records logical installed app bytes, executable bytes, resource bytes and compressed DMG bytes. The measurements are available in the job log and `macos-size-comparison` artifact. For the v0.3 PR the baseline is commit `7078da8`; subsequent packaging PRs compare the base revision. [The comparison on 2026-12-24](https://github.com/dereknguyen269/rsman/actions/runs/51513008565) measured both revisions on one macOS arm64 runner:

| Measurement | Before | After | Saved |
| --- | ---: | ---: | ---: |
| Installed app (logical bytes) | 7,556,694 B | 6,920,253 B | 636,441 B (8.42%) |
| Executable | 6,362,576 B | 6,362,576 B | 0 B |
| Resources | 1,187,898 B | 551,201 B | 636,697 B (53.60%) |
| Compressed DMG | 3,750,625 B | 3,693,755 B | 56,870 B (1.52%) |

The comparison uses the two candidate revisions before the final version bump, not v0.2.6 versus v0.3.0. Actual released artifacts may differ slightly.

To compare your own builds, run `npm ci`, `npm run build:script`, and `cargo tauri build --bundles dmg` in the desktop directory, then run `python3 scripts/measure-app-size.py desktop/target/release/bundle` from the repo root.
