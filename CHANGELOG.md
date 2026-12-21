# Rattlepack release notes

## 0.5.0-alpha.0 · Incremental JavaScript watch builds

### Try it

From a configured Apple Silicon checkout, run the following with an output
directory outside the project and any watched workspaces.

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios --watch --out "$OUT/main.jsbundle"
```

Add `--babel` or `--worklets` for an app that requires those transforms.
After the initial build, edit a component without changing its dependencies.
Look for `timings.incremental` and `transformed` in the CLI output.
`timings.emitTotal` includes atomic JS replacement. It excludes waiting for
the filesystem notification and the watch debounce.

### What's changed

- The watcher retains a transform worker and the graph checked by Rattle.
  An edit with matching dependency slots reuses module IDs and rewrites
  only the affected factories in memory. The output is a complete JS bundle.
- Local source watches complement recursive directory events. The watcher
  filters stale installation events and coalesces duplicate notifications.
- Import changes, file replacement, configuration changes and unresolvable
  optional dependencies take the full build path. A failed batch discards
  its in-memory changes before the next build.
- CI runs Biome lint and selected formatting checks along with the native
  and React Native test suites. Packaging targets Darwin arm64 and keeps
  the transform lock in the npm archive.

### Rocket.Chat edit latency

On an Apple M1 Max, the median time from saving `app/register.ts` to
receiving the CLI completion line was 24.86 ms on iOS and 24.63 ms on
Android. Of 20 edits per platform, 14 on iOS and 14 on Android finished
within 30 ms. Each edit transformed one module and wrote the full JS file.
See the [benchmark](https://github.com/ananjaemin/rattlepack/blob/main/bench/edit-speed.md)
for the sample distribution and limitations.

### Scope

The optimization applies to the standalone JS watcher. Source maps, asset
copying, Hermes compilation and Metro compatibility mode use the full build
path. A worker created from a disk snapshot can incur startup cost on the
first edit. File event delivery and Babel plugin costs vary by project.
See [cache behavior](docs/babel-cache.md) for external plugin inputs.

## 0.4.1 · Persistent Babel transforms

- Reuse Babel and Worklets outputs between Node processes. Invalidate the
  cache on configuration, environment and tracked plugin input changes.
- Handle package export patterns and watcher resource limits. Resolve
  hoisted runtime packages in the installation check.
