# Rattlepack release notes

## Unreleased

These three cases used to build without a warning and load the wrong file.

- `false` entries in `react-native` and `browser` maps now give an empty module.
  Node-only files are no longer bundled in their place.
- Entries that redirect a package, a package subpath or the package entry
  are followed, with the same defaults as Metro 0.88.
- `import` and `require` of the same package in one module resolve separately
  when its `exports` differ. Both used to load the `require` file.

Also fixed: `import()` with a plain template literal failed at runtime.

## 0.5.0-alpha.2 · Reliable saves in watch mode

- Saving a recently created file in watch mode no longer triggers a full
  rebuild when macOS reports the save as a rename. Files replaced on disk
  still take the full path.
- Watch mode no longer loses a save made right after a bundle is written,
  before the operating system watch on that file is active.
- `setup` and `prove:graph` fall back to a mirror of the pinned Rattle
  toolchain and check the same SHA-256 digests.
- Releases are published from CI with npm provenance after the full checks pass.
- The package ships only the English README, so npm no longer picks a
  translation as the package README.

## 0.5.0-alpha.1 · Faster first imports in watch mode

- Release Rattlepack under the [MIT license](LICENSE).
- Overlap dependency discovery and transforms. Reuse exact file matches
  and resolve eligible package-local imports in batches.
- Use single-pass SWC transforms for eligible vendor modules. Skipping
  compression increased the first-import JS fixture by 0.91%.
- Add [resolution](docs/optimization-proof.md) and [ordered batch proofs](docs/stream-proof.md).
  These models assume deterministic transforms and ordered result collection.
- [Watch benchmark and raw samples](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)
  cover ten runs per bundler on one minimal iOS app.

## 0.5.0-alpha.0 · Incremental JavaScript watch builds

- Added Rattle contracts for graph visitation and bounded offsets, plus
  AnTT proofs for valid, completed traversal traces and fixed-layout
  incremental assembly. See [scope](docs/invariants.md).
- [Rocket.Chat benchmarks](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)
  measured 1.95 s vs 3.89 s mean first package import time after detection.

- Large JS/TS imports can now use all configured watch workers without
  restarting discovery after 64 new modules. Measure first package
  imports with `IMPORT_EDITS=packages bash bench/production.sh edit-speed`.

- New JS and TS imports in production watch mode reuse encoded factory
  bodies. A persistent native resolver reads a fresh filesystem snapshot
  for each batch. Measure new imports with `IMPORT_EDITS=fresh`.

- Incremental JS watch builds now reuse the graph for small local import
  changes. The CLI reports `timings.relink` for dependency changes and
  `timings.layoutHit` when the previous layout can be reused.
- The watcher filters delayed duplicate saves across graph updates, drains
  active transforms on shutdown and retries a stopped worker's edit once
  through full discovery.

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

- The watcher retains a transform worker pool and the graph checked by Rattle.
  An edit with matching dependency slots reuses module IDs and rewrites
  only the affected factories in memory. The output is a complete JS bundle.
- Local source watches complement recursive directory events. The watcher
  filters stale installation events and coalesces duplicate notifications.
- New JSON or asset dependencies, file replacement, configuration changes and unresolvable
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
