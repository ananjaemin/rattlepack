# Rattlepack

React Native build tools for Apple Silicon. Rattlepack combines a native Rattle
resolver, a persistent source graph and a checked JavaScript linker with the
React Native project's existing Metro transforms.

**0.1.0 preview** · macOS 13+ arm64 · tested with Node 24, React Native 0.89.1
and Metro 0.88.2. Use trusted projects only. This checkout is private and
unlicensed. No compiler binaries or application code are distributed here.

## Start from a clean checkout

```sh
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

Setup downloads two SHA-256 pinned [community Rattle release assets](scripts/setup.sh)
under `.darwin/`. The driver builds a local Mach-O executable using the
baseline backend and `--unproved`. The checks below are executable tests.
The ARM64 build has no formal proof guarantee.

## Bundle an existing React Native app

Set APP to an installed app with an index.js entry and Metro configuration.
Run these commands from the Rattlepack checkout.

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

The entry is relative to APP. Output paths are relative to the shell's working
directory. Keep the map beside the bundle and use dedicated asset directories.
Watch mode monitors the app, Metro project root and watchFolders. Place all
outputs outside those trees. Restart after configuration or dependency changes.
The command defaults to minified production JS, with `--no-minify` and
`--workers 1` through `--workers 16` available. It does not run a dev server,
provide Fast Refresh or compile an app binary.

Metro 0.88.x supplies resolution, transforms, polyfills, wrappers and optional
maps. Asset copying uses the app's RN community CLI plugin. The
[native linker](src/link.rt) validates byte lengths, entry membership,
references and unique numeric IDs before emitting modules in ID order.
Custom serializers and nonnumeric module IDs are unsupported. This integration
uses internal Metro APIs. Verify your app before changing its build pipeline.

## Analyze large workspaces

```sh
./rattlepack resolve react-native --from "$APP/index.js" --platform ios
./rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
./rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

Use the last example when the sibling packages directory exists. Graph commands
extract literal dependencies in parallel with Hermes and Babel workers.
Rattle handles ordered package exports, directory indexing, graph traversal,
cycle detection and reverse invalidation. This source graph can include dead
branches and omit transform-injected dependencies. It is separate from the
transformed graph used by the bundle command.

- [Resolver, FileMap, Darwin and graph CLI](docs/reference.md)
- [Persistent daemon and revision deltas](graph/daemon.md)
- [Multi-root graph watching and error recovery](docs/watch.md)
- [Native graph invariants and test oracle](docs/invariants.md)

## Evidence

- [Bundle comparison](bench/bundle.md) covers both platforms, cache settings and output equality.
- [Incremental graph](bench/incremental.md) measures client round trips including delta application.
- [Scale checks](bench/scale.md) cover 100,000 graph nodes and a 20-package workspace.
- [Resolver replay](bench/README.md) and [source graph baseline](bench/graph.md) measure separate stages.

See [contributing](CONTRIBUTING.md) for the disposable RN test and release checks.
