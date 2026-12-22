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
