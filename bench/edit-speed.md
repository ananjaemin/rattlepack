# Incremental production JavaScript builds

Run `bash bench/production.sh edit-speed` on a configured Apple Silicon Mac.
The script creates a disposable copy of [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e)
with RN 0.88.2 and its locked dependencies, applies the app's patches, and
starts the standalone CLI with `--watch --worklets` and three workers.

The parent waits for the initial build. It writes a global assignment into
`app/register.ts`, changes the number 18 more times and restores the original
source on the twentieth edit. The first and last edits change the module
length. The intervening edits have equal lengths. Each edit follows a 150 ms
pause outside the timer. Each output must contain the expected marker or
match the original JS byte for byte on restoration. The script also requires
one transform and a successful incremental build on every iteration.

[Samples](edit-speed.json) use milliseconds. The parent measures `elapsed`
from just before writing the source until receipt of the CLI completion
line. This includes filesystem delivery, debounce, transform, linking and
atomic replacement of the complete JS file. The CLI measures `emit` from
the start of the build through file replacement. The `transform` field
includes loading the source and validating dependencies. Reading the result
for verification is outside the timer.

These are ordinary in-place saves within a running watch session. The
benchmark excludes graph changes, atomic editor renames, maps, asset
copying, Hermes compilation and device refresh. The [previous edit probe](babel-speed.md)
started a fresh process for each build. It used a different execution mode.

## Previously unimported dependencies

Run `IMPORT_EDITS=fresh bash bench/production.sh edit-speed`. Before each
platform starts, the test creates 20 local TypeScript files with distinct
global assignments. None are initially imported. Each save appends a new
side-effect import to `app/register.ts` and keeps the preceding imports.
The harness checks all 20 markers after every save, requires exactly two
transforms and rejects reuse of a prior layout. Each sample records
`newModule`, `layoutHit`, `link`, `transform`, `emit` and `elapsed`.
These are small leaf modules. Installing packages, creating files while
watching and importing large dependency trees are separate workloads.

## Import changes

Run `IMPORT_EDITS=1 bash bench/production.sh edit-speed` for a separate
20-save sequence per platform. The test creates a local TS module before
starting the watcher. It alternates adding a side-effect import and restoring
the original file. Each addition must include the imported marker and each
removal must restore the original bytes. Every save must use incremental
relinking. The first addition creates a new layout. Later samples report
`layoutHit` when a previously checked graph can be reused. Report the
first addition separately when comparing against a different bundler.
`emit` includes the full JS write and excludes file detection latency.
The table below covers the original fixed-dependency test only.

## Apple M1 Max, Node 24.22.1

This run shared a heavily loaded machine. The 30 ms target is evaluated
against the full elapsed time. The first three timing columns are medians.
P95 uses the 19th sorted observation out of 20. All times are in milliseconds.

| Platform | Transform | Emit | Elapsed | Elapsed p95 | Max | Within 30 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| iOS | 13.20 | 20.96 | 24.86 | 46.36 | 52.57 | 14/20 |
| Android | 10.71 | 17.43 | 24.63 | 55.14 | 73.61 | 14/20 |

## First imports of installed packages

Run `IMPORT_EDITS=packages bash bench/production.sh edit-speed`. The fixture
includes lodash-es 4.17.22. The script unpacks date-fns 4.1.0 and ramda
0.30.1 before startup. Each save adds one namespace import in that order
and exposes it on globalThis, retaining earlier imports. It checks the
markers, module deltas and transform counts and rejects full rebuilds and
layout hits. Each package contributes one observation per platform.
In the output, `bytes` describes the initial bundle and `modules` is the
final count. Each `added` value is the increase since the preceding save.
Installation, initial bundling, Hermes compilation and device refresh are
outside the timed interval.
