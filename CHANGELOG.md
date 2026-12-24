# Rattlepack release notes

## 0.8.0-alpha.0 · Expo apps, faster builds and a prebuilt binary

- `require.context` works, with Metro's modes and defaults. It used to fail the build.
- `bundle` builds [Expo apps](docs/expo.md) of SDK 58, including Expo Router. It uses
  Expo's Babel preset, `EXPO_PUBLIC_*` variables, app config and `tsconfig.json` paths.
  The default app has the same modules as with Expo's CLI on both platforms, and its
  iOS release bundle was run on a simulator.
- `start` serves Expo apps to debug builds, with Fast Refresh. Saving an `.env` file
  reloads the app.
- Add a config plugin for Expo apps. With `"plugins": ["rattlepack"]` in `app.json`,
  release builds made by Xcode and Gradle use Rattlepack.
- [NativeWind 4](docs/nativewind.md) works without its Metro configuration. The styles are
  the same as from NativeWind's, and saving a class or the stylesheet updates the app.
- `alias` in `rattlepack.json` takes `false`, which leaves a package out of the app.
- `start` works for a React Native app that uses packages from Expo. It used to stop at
  Expo's hot reload client.
- An app that depends on `expo` is now built as an Expo app. A React Native app that
  only uses packages from Expo needs `"expo": false` in `rattlepack.json`.
- Adding or removing an import updates the running app. It used to reload, also when an edit
  used a syntax or hook that needs a helper from Babel for the first time.
- A build after an edit compiles the edited files and leaves the rest of the graph alone.
  It used to resolve every import again. For Rocket.Chat, with 5,921 modules, a release
  build after an edit takes 1.2 s, and 3.7 s with Metro. A new file that nothing imports no
  longer causes any work. [What is reused and why it is safe](docs/reuse-proof.md)
- Linking and writing the source map take a fifth of the time, because the module code
  is no longer sent to the native linker.
- The dev server of a large app starts much faster with a warm cache. Rocket.Chat has its
  first bundle after 0.7 s, and after 3.8 s with Metro.
- Caches of more than 128 MiB are saved too, up to 1 GiB. Large apps used to start from
  nothing every time.
- With a Babel configuration, as in Expo apps, a file only goes through the plugins that
  change it. SWC does the rest. A first build and the first save in a dev session take
  less time, and `--minify` gives smaller bundles. [Which plugins run](docs/babel-cache.md#which-plugins-run)
- Exports that never change are plain values in release bundles, as with Babel. Each used to
  have a getter. The Hermes bytecode of Rocket.Chat is 3.3% smaller with `-g0`.
- Flow code is read by Flow's own parser. It is faster, and it reads newer syntax than the
  parser before, such as `-readonly` in the mapped types of React Native's nightly builds.
- A first build takes less memory and CPU time. Workers clean up earlier, files for Babel go
  to workers that have it loaded, and packages without `require` are parsed once less.
  What a parser was only loaded for to find a name or a type is now read off the text,
  and the parser still looks at files where that is not certain.
- `bundle` and `start` begin their work while React Native's CLI is still loading. A first
  build of Expo apps loads Babel while it looks for native modules.
- The check that a bundle is complete is now [proved](docs/invariants.md#rattle-proof-for-the-linker):
  if it accepts, no module ID occurs twice and every reference has its module.
  [What is proved, and what is not](docs/proofs.md) lists the rest.
- The npm package contains the native binary. `setup` no longer downloads a compiler, and
  you can leave it out. `setup --from-source` still builds the binary on your Mac.
- `yarn rattlepack` works with Yarn 4, which runs the command with Node. It used to stop
  with a syntax error.
- The [supported versions](docs/support.md) are the two newest minors of React Native. A
  weekly workflow tests them and the nightly version.
- `--watch` compiles only the edited modules with `--map`, `--assets` and `--hbc` too.
- Add `--hbc-map FILE`, a source map for the bytecode from `--hbc`. It is the same as
  from React Native's `compose-source-maps.js`.
- Add a guide to [crash reports](docs/crash-reports.md). Errors in release builds of a React
  Native and an Expo app led to the right source lines, also with Sentry's command line tool.
- `--hbc` does not run Hermes again when the bundle is the same.
- Add [benchmarks of three real apps](https://github.com/ananjaemin/rattlepack/tree/main/bench/apps)
  with Metro and Metro + SWC.
- Add a [compatibility table](docs/compatibility.md) for 40 packages, from comparing a screen of
  each with Metro on both platforms.

## 0.7.0-alpha.0 · React Native CLI, Reanimated and DevTools

**React Native CLI.** `rattlepack/commands.cjs` provides `start` and `bundle`
for `react-native.config.js`, so `run-ios`, `run-android` and native release
builds can run without Metro. See [setup](docs/react-native-cli.md).

**Settings.** `rattlepack.json` holds import aliases, source extensions, watch folders and
polyfills for `start` and `bundle`. See [the settings](docs/config.md).

Running the React Native 0.89.1 template on a simulator exposed output that
built without a warning and failed in the app:

- Closures created in a loop all saw the last value, because Hermes gives `let`
  and `const` one binding for the whole loop. The template showed a white screen.
  Block scoping is now lowered, as Metro does.
- Native components had no static view configs, so events that only native code
  declares were not registered. Codegen now runs on their specs.
- Async generators are lowered. Hermes refuses to compile them.
- Unminified release bundles no longer contain development-only branches.

Comparing whole bundles with Metro's, file by file and by running them on Hermes,
turned up more. The [remaining differences](docs/metro.md) are listed.

- `Platform.OS` and `Platform.select()` are replaced at build time. A file that only
  the other platform requires is no longer looked up, which failed the build when it
  was missing, or bundled. The template's minified bundle is 2.2% smaller.
- An import that nothing uses still runs its module, unless TypeScript or Flow
  removes it.
- Class fields are assigned, not defined, and a field without a value is left out.
  It used to reset what the parent's constructor had stored.
- Modules run in sloppy mode unless they ask for strict mode. Older packages that
  read the global object from `this` or assign undeclared names failed.
- JSX strings that span lines are joined with one space.
- An error while a module loads goes to React Native's error handler instead of
  leaving the bundle.
- On Android, assets use the resource folders React Native expects: `raw` for
  anything that is not an image, and `drawable-NNNdpi` for unusual scales. On iOS
  only the scales 1, 2 and 3 are copied.
- Unminified release bundles, which Xcode and Gradle hand to Hermes, share helpers
  and refer to modules by number, as minified ones already did. The template's
  bytecode was 12% larger than Metro's and is now 1% smaller.

The dev server:

- Saving a file outside the bundle, or saving through a temporary file as vim
  and `sed -i` do, no longer reloads the app and loses its state.
- Build errors are printed in the terminal, and shown in the app, with their file, line
  and code. An import that cannot be resolved and broken JSON have a position too.
  The error disappears when the file is fixed.
- Errors thrown by the app show the original file and line, also after an edit. See
  [errors in the app](docs/hot.md#errors-in-the-app).
- React Native DevTools connects, with the original files, breakpoints and links from
  the console. `r`, `d` and `j` in the terminal reload the app, open its dev menu and
  open DevTools. See [the keys](docs/hot.md#keys-and-react-native-devtools).
- `start --lan` lets phones on the same network connect. The debugger still opens only
  on this Mac. See [devices on the network](docs/hot.md#devices-on-the-network).
- A build error that is fixed while the app is disconnected no longer stays on screen.
- A file read while it is still being written no longer shows a syntax error that
  is not in the file.
- `/status` names the project, so `run-ios` and `run-android` reuse the server.
- `10.0.2.2` is accepted, so Android emulators need no port forwarding.
- `--babel` and `--worklets` work with `start`, so Reanimated
  apps can use the dev server. An edit to the Babel configuration is picked up
  without a restart. In bundle mode, editing a worklet reloads the app. See
  [Babel and Worklets](docs/hot.md#babel-and-worklets).

Running Reanimated 4 in an app exposed two release bugs:

- Minified bundles could run a call after code that reads or deletes a global,
  because SWC treats such code as harmless. `const ok = install(); delete
  globalThis.holder;` deleted first, and Reanimated did not start. Three of SWC's
  optimizations are now off. The template's minified JS is 1.5% larger, and its
  bytecode 0.4%.
- `--worklets` bundles did not start with Worklets 0.14, which needs
  `require.resolveWeak`. It is now supported with a path known at build time.
- Source maps of bundles made with `--worklets` name the original file of a worklet. They
  pointed at a source that the map did not have.

These three package cases used to build without a warning and load the wrong file.

- `false` entries in `react-native` and `browser` maps now give an empty module.
  Node-only files are no longer bundled in their place.
- Entries that redirect a package, a package subpath or the package entry
  are followed, with the same defaults as Metro 0.88.
- `import` and `require` of the same package in one module resolve separately
  when its `exports` differ. Both used to load the `require` file.

Also fixed:

- `import()` with a plain template literal failed at runtime.
- `require.context`, and `require()` or `import()` with a path that is only known
  at runtime, now fail the build with their location. They used to build without a
  warning and throw in the app. As in Metro, `require()` inside a package still
  builds and throws only if it runs. Joined strings such as `'./' + 'a'` work.
- `start` and `bundle` warn when the project has a Babel or Metro configuration
  that they do not use, unless it is the one from the React Native template.
- `start` and `bundle --watch` name packages outside the watched folders, where
  edits can be missed.
- Builds no longer depend on hoisting. With Yarn's `pnpm` linker every build failed,
  and with pnpm `--engine metro` and `--hbc` did.
- On a busy Mac, a build could occasionally hang because the native linker missed
  the end of its input.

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
