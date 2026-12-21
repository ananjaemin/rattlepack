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

## Apple M1 Max, Node 24.22.1

This run shared a heavily loaded machine. The 30 ms target is evaluated
against the full elapsed time. The first three timing columns are medians.
P95 uses the 19th sorted observation out of 20. All times are in milliseconds.

| Platform | Transform | Emit | Elapsed | Elapsed p95 | Max | Within 30 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| iOS | 13.20 | 20.96 | 24.86 | 46.36 | 52.57 | 14/20 |
| Android | 10.71 | 17.43 | 24.63 | 55.14 | 73.61 | 14/20 |
