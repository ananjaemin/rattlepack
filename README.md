<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

React Native build tools for Apple Silicon. Edit a component and send just the changed module to a running app. Trace an import across a monorepo, find cycles, or see which modules a change affects.

**0.2.0 preview** · macOS 13+ arm64 · Tested with Node.js 24, React Native 0.89.1 and Metro 0.88.2

[Quick start](#quick-start) · [Local HMR](#local-hmr) · [Production bundles](#production-bundles) · [Workspace analysis](#workspace-analysis) · [Documentation](#documentation)

## Performance

Median time in milliseconds on an Apple M1 Max using the React Native community template. Lower is faster.

| Operation | Metro | Rattlepack |
|---|---:|---:|
| App.tsx · development transform | 6.018 | 3.330 |
| App.tsx · minified transform | 8.719 | 4.149 |
| iOS · HMR delivery | 224.043 | 11.052 |
| Android · HMR delivery | 651.747 | 8.508 |
| iOS · production JS | 340.44 | 287.70 |
| Android · production JS | 321.06 | 305.90 |
| iOS · production JS and map | 327.74 | 300.95 |
| Android · production JS and map | 311.95 | 287.71 |

- **Transforms** measure a single file in one process. They exclude file watching, resolution and IPC.
- **HMR** measures file write to decoded WebSocket message. Device rendering is outside the timer. Metro used Watchman and Rattlepack used local file watches. Event latency varied widely on this shared Mac.
- **Production** measures repeated builds with warm caches. Both tools used Metro's graph. Rattlepack transformed two app files and reused validated link output and source maps for identical inputs.

[Methods and raw samples](bench/hot.md) include an earlier run where Metro was faster on Android with source maps. Measure cold builds and dependency changes on your own app before adopting the tool.

## Quick start

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

[Setup](scripts/setup.sh) downloads a community Rattle compiler and runtime to `.darwin/` and checks both SHA-256 digests. The driver produces a native Mach-O executable with the baseline ARM64 backend and `--unproved`. This build has no formal proof guarantee. Use trusted projects only.

## Local HMR

Run from the Rattlepack checkout. Set `APP` to an installed React Native project with an `index.js` entry and Metro configuration.

```sh
APP=/absolute/path/to/mobile
./rattlepack start index.js --root "$APP" --port 8081
```

Load `http://127.0.0.1:8081/index.bundle?platform=ios` from a development client, or use `platform=android` with port forwarding. Edit a component. The server sends new module factories over WebSocket and asks React Refresh to update accepting components. Dependency changes can trigger a full reload.

The [app transform engine](docs/hot.md) uses esbuild for JS, JSX, TS and TSX. Metro supplies the initial graph, vendor and Flow transforms, and the development runtime. State retention depends on the refresh boundary. The loopback server does not serve separate assets or debugger endpoints.

## Production bundles

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

The default `--engine metro` preserves the app's transforms. Use `--engine rattle` to try the app engine. Both paths use the [Rattle linker](src/link.rt) to check lengths, the entry, module references and unique numeric IDs. Custom serializers are unsupported.

The entry is relative to `APP`. Outputs are relative to the shell's working directory. Keep them outside Metro's watched roots. Use `--no-minify` to disable minification and `--workers 1` through `--workers 16` to control parallelism. Restart after changing dependencies or configuration.

## Workspace analysis

```sh
./rattlepack resolve react-native --from "$APP/index.js" --platform ios
./rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
./rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

The watch example assumes a sibling `packages` directory. Hermes and Babel workers extract literal imports in parallel. Rattle resolves package exports, indexes directories, traverses the graph and finds cycles and affected importers. This source graph can include dead branches and omit dependencies introduced by transforms.

## Documentation

| Topic | Guides |
|---|---|
| Native core | [Darwin, resolver and FileMap](docs/reference.md) · [Graph invariants](docs/invariants.md) |
| Incremental builds | [Daemon and revision deltas](graph/daemon.md) · [Multi-root watching](docs/watch.md) |
| Measurements | [Resolver](bench/README.md) · [Graph](bench/graph.md) · [Incremental](bench/incremental.md) · [100k-node scale test](bench/scale.md) |
| Compatibility | [Bundle parity](bench/bundle.md) · [Transforms and HMR](docs/hot.md) · [Contributing](CONTRIBUTING.md) |

Private preview · `UNLICENSED`. Run `npm run test:rn` for the disposable React Native integration suite.
