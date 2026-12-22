<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

React Native build tools for Apple Silicon. Edit a component and send just the changed module to a running app. Trace an import across a monorepo, find cycles, or see which modules a change affects.

Build iOS and Android bundles and serve local HMR without loading Metro.

**0.5.0-alpha.1 preview** · macOS 13+ arm64 · Tested with Node.js 24, React Native 0.88.2 / 0.89.1 and Metro 0.87.2 / 0.88.2

[Quick start](#quick-start) · [Local HMR](#local-hmr) · [Production bundles](#production-bundles) · [Workspace analysis](#workspace-analysis) · [Documentation](#documentation)

[Release notes](CHANGELOG.md) · For incremental JS builds, use `--watch` without `--map`, `--assets` or `--hbc`. Small local JS and TS import changes reuse the graph and relink the bundle.

[Graph and incremental proofs · scope](docs/invariants.md) · [Watch benchmarks vs Metro and Re.Pack](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)

## Quick start

From the root of your React Native app, choose one package manager. Run setup once after installing or upgrading. Yarn users should use the `node-modules` linker.

**npm**

```sh
npm install -D rattlepack@alpha
npx rattlepack setup
npx rattlepack doctor
```

**pnpm**

```sh
pnpm add -D rattlepack@alpha
pnpm exec rattlepack setup
pnpm exec rattlepack doctor
```

**Yarn**

```sh
yarn add -D rattlepack@alpha
yarn rattlepack setup
yarn rattlepack doctor
```

[Setup](scripts/setup.sh) downloads a community Rattle compiler and runtime to `.darwin/` and checks both SHA-256 digests. The driver produces a native Mach-O executable with the baseline ARM64 backend and `--unproved`. This build has no formal proof guarantee. Use trusted projects only.

## Local HMR

Run from the app directory containing `index.js`. In the examples below, you can replace `npx rattlepack` with `pnpm exec rattlepack` or `yarn rattlepack`.

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

Load `http://127.0.0.1:8081/index.bundle?platform=ios` from a development client, or use `platform=android` with port forwarding. Edit a component. The server sends new module factories over WebSocket and asks React Refresh to update accepting components. Dependency changes can trigger a full reload.

[HMR](docs/hot.md) · `--watch-folder DIR`

## Production bundles

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

The default `--engine rattle` uses the native resolver and [linker](src/link.rt), parallel SWC transforms and the Rattlepack runtime. It ignores Metro and Babel configuration. Use `--engine metro` for compatibility with the app’s Metro 0.87.x / 0.88.x installation. Custom serializers are unsupported.

`--no-minify` · `--workers 1…16` · `--watch-folder DIR`

## Workspace analysis

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

The watch example assumes a sibling `packages` directory. Hermes and Babel workers extract literal imports in parallel. Rattle resolves package exports, indexes directories, traverses the graph and finds cycles and affected importers. This source graph can include dead branches and omit dependencies introduced by transforms.

## Persistent Babel cache

On unchanged Rocket.Chat production builds, median time fell from 9,816 ms with Metro to 230 ms with Rattlepack on iOS and from 7,894 ms to 218 ms on Android. Each median covers three fresh processes.

[Measurements](bench/babel-speed.md) · [Cache limits](docs/babel-cache.md)

## Production bundle size

Full Rocket.Chat app, built from `index.js` with Metro imports blocked in Rattlepack. Both tools use the same Hermes flags per row.

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 10,275,679 | −9.4% |
| iOS · Hermes | 14,572,251 | 14,006,805 | −3.9% |
| iOS · Hermes -g0 | 12,095,680 | 11,747,572 | −2.9% |
| Android · JS | 11,355,861 | 10,294,515 | −9.3% |
| Android · Hermes | 14,604,514 | 14,040,343 | −3.9% |
| Android · Hermes -g0 | 12,122,384 | 11,775,308 | −2.9% |

The JS VM verified app registration and one gesture worklet with mocked native modules. Device behavior is unverified. Use `--worklets` for this app and `--hbc-compact` to omit Hermes debug info.

[Rocket.Chat · 0.4.0](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## Develop from source

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

## Documentation

| Topic | Guides |
|---|---|
| Native core | [Darwin, resolver and FileMap](docs/reference.md) · [Graph invariants](docs/invariants.md) |
| Incremental builds | [Daemon and revision deltas](graph/daemon.md) · [Multi-root watching](docs/watch.md) |
| Measurements | [Resolver](bench/README.md) · [Graph](bench/graph.md) · [Incremental](bench/incremental.md) · [100k-node scale test](bench/scale.md) |
| Compatibility | [Bundle parity](bench/bundle.md) · [Transforms and HMR](docs/hot.md) · [Contributing](CONTRIBUTING.md) |

Public preview · [MIT](LICENSE). Run `npm run test:rn` for the disposable React Native integration suite.
