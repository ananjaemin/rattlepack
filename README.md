<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

React Native build tools for Apple Silicon. Edit a component and send just the changed module to a running app. Trace an import across a monorepo, find cycles, or see which modules a change affects.

Build iOS and Android bundles and serve local HMR without loading Metro.

**0.3.0 preview** · macOS 13+ arm64 · Tested with Node.js 24, React Native 0.89.1 and Metro 0.88.2

[Quick start](#quick-start) · [Local HMR](#local-hmr) · [Production bundles](#production-bundles) · [Workspace analysis](#workspace-analysis) · [Documentation](#documentation)

## Performance

Median time in milliseconds on an Apple M1 Max using the React Native community template. Lower is faster.

| Build | Metro (ms) | Rattlepack (ms) |
|---|---:|---:|
| iOS · Development · Empty | 9564.52 | 1832.64 |
| iOS · Development · Warm | 1282.64 | 142.95 |
| iOS · Production · Empty | 14642.63 | 2868.26 |
| iOS · Production · Warm | 1564.43 | 123.88 |
| Android · Development · Empty | 9573.47 | 1931.75 |
| Android · Development · Warm | 1272.33 | 110.05 |
| Android · Production · Empty | 19664.84 | 2998.3 |
| Android · Production · Warm | 2215.79 | 130.46 |

Three fresh processes per condition, with source maps off. Production JS was about 41% larger on this template. [Benchmark](bench/startup.md) · [JSON](bench/startup.json)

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

Run from the Rattlepack checkout. Set `APP` to an installed React Native project with an `index.js` entry.

```sh
APP=/absolute/path/to/mobile
./rattlepack start index.js --root "$APP" --port 8081
```

Load `http://127.0.0.1:8081/index.bundle?platform=ios` from a development client, or use `platform=android` with port forwarding. Edit a component. The server sends new module factories over WebSocket and asks React Refresh to update accepting components. Dependency changes can trigger a full reload.

[HMR](docs/hot.md) · `--watch-folder DIR`

## Production bundles

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

The default `--engine rattle` uses the native resolver and [linker](src/link.rt), parallel SWC transforms and the Rattlepack runtime. It ignores Metro and Babel configuration. Use `--engine metro` for compatibility with the app’s Metro 0.88.x installation. Custom serializers are unsupported.

`--no-minify` · `--workers 1…16` · `--watch-folder DIR`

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
