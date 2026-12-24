<p align="center"><img src="docs/banner.webp" alt="Rattlepack" width="100%"></p>

<p align="center"><b>React Native bundling and hot updates without loading Metro, built for Apple Silicon</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/rattlepack"><img src="https://img.shields.io/npm/v/rattlepack/alpha?style=flat-square&labelColor=0c1222&color=1a9c7b&label=npm" alt="npm 0.7.0-alpha.0"></a>
  <a href="#status-and-limits"><img src="https://img.shields.io/badge/macOS_13%2B-arm64-1a9c7b?style=flat-square&labelColor=0c1222" alt="macOS 13+ arm64"></a>
  <a href="#status-and-limits"><img src="https://img.shields.io/badge/React_Native-0.88_%7C_0.89-1a9c7b?style=flat-square&labelColor=0c1222" alt="React Native 0.88 and 0.89"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a9c7b?style=flat-square&labelColor=0c1222" alt="MIT license"></a>
</p>

<p align="center"><a href="#quick-start">Quick start</a> · <a href="#benchmarks">Benchmarks</a> · <a href="#usage">Usage</a> · <a href="#status-and-limits">Status and limits</a> · <a href="#documentation">Documentation</a></p>

<p align="center"><b>English</b> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

Rattlepack builds iOS and Android bundles, serves local HMR and analyzes monorepo dependency graphs. Its module resolver, graph core and linker are native code written in Rattle, and SWC transforms your app in parallel.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/apps.svg" alt="Median times of Rattlepack, Metro and Metro + SWC in three iOS apps. A release build after an edit takes 347 ms with Rattlepack and 1,094 ms with Metro in the React Native template, 782 and 1,915 ms in Expo, and 1,172 and 3,917 ms in Rocket.Chat. The dev server start and HMR updates are faster than with Metro too." width="100%"></a></p>

- **Fast rebuilds.** Watch mode transforms only what changed and relinks the bundle, including when you add or remove an import.
- **Local HMR.** The dev server sends changed modules over WebSocket and React Refresh updates the components that accept them.
- **Production output.** Write minified JS, source maps, assets and Hermes bytecode with one command.
- **Babel when you need it.** Builds and the dev server can run your project’s Babel plugins, Reanimated and Worklets, with results cached across builds.
- **Workspace analysis.** Trace an import across packages, find cycles and list the modules a change affects.
- **Proved graph rules.** Rattle proofs cover [specific graph and relinking properties](docs/invariants.md). They do not cover the compiled binary.

## Quick start

You need an Apple Silicon Mac with macOS 13 or later. From the root of your React Native app, install Rattlepack and run setup. Run setup again after each upgrade.

```sh
npm install -D rattlepack@alpha
npx rattlepack setup
npx rattlepack doctor
```

<details>
<summary>Use pnpm or Yarn</summary>

**pnpm**

```sh
pnpm add -D rattlepack@alpha
pnpm exec rattlepack setup
pnpm exec rattlepack doctor
```

**Yarn** (with the `node-modules` or `pnpm` linker)

```sh
yarn add -D rattlepack@alpha
yarn rattlepack setup
yarn rattlepack doctor
```

</details>

Then start the dev server from the directory that contains `index.js`.

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

Load `http://127.0.0.1:8081/index.bundle?platform=ios` from a development client and edit a component. On Android, use `platform=android`. The emulator reaches the server at `10.0.2.2:8081`; a USB device needs `adb reverse tcp:8081 tcp:8081`. For a phone on the same Wi-Fi, add [`--lan`](docs/hot.md#devices-on-the-network). A dependency change can reload the whole app. See [how HMR works](docs/hot.md).

## Benchmarks

### Real apps

Release builds and the dev server on iOS for the React Native template, Expo’s default app and [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative) with 5,922 modules. Metro + SWC is Metro with [react-native-swc](https://github.com/oblador/react-native-swc), which shows how much comes from replacing Babel alone.

Medians of five rounds on a shared M1 Max, with the `main` branch after 0.7.0-alpha.0. This version is not on npm yet. A release includes the source map and assets, but not Hermes. The dev server time ends with the first bundle, and HMR ends when the client receives the update.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/first-build.svg" alt="First release build with an empty cache. The template takes 0.8 s with Rattlepack, 3.2 s with Metro and 1.7 s with Metro + SWC. Expo takes 2.5, 8.8 and 3.1 s. Rocket.Chat takes 10.0 s with Rattlepack and 18.8 s with Metro." width="100%"></a></p>

- **Only the Babel plugins that change a file run on it.** SWC does the rest. A first build of Expo takes a third of Metro’s time, and Rocket.Chat about half.
- **Metro + SWC has Expo’s first dev bundle sooner with an empty cache**, after 2.0 s instead of 2.6 s. It leaves out React Compiler, which the app turns on. It cannot build Rocket.Chat.
- **[Rollipop](https://github.com/rollipop-dev/rollipop) is slightly faster for a first build of the template**, 0.68 s instead of 0.76 s, and uses the least CPU time and memory. We measured it with the template only.


<details>
<summary>All times</summary>

| App and task | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| Template · release, empty cache | 758 ms | 3,227 ms | 1,723 ms | **684 ms** |
| Template · release after an edit | **347 ms** | 1,094 ms | 999 ms | 644 ms |
| Template · dev server start, warm cache | **376 ms** | 1,084 ms | 1,107 ms | 1,089 ms |
| Template · save to HMR update | **4.1 ms** | 117 ms | 113 ms | 76.9 ms |
| Expo · release, empty cache | **2,539 ms** | 8,841 ms | 3,092 ms | – |
| Expo · release after an edit | **782 ms** | 1,915 ms | 1,888 ms | – |
| Expo · dev server start, warm cache | **397 ms** | 1,277 ms | 1,154 ms | – |
| Expo · save to HMR update | **20.6 ms** | 106 ms | 90.8 ms | – |
| Rocket.Chat · release, empty cache | **10,028 ms** | 18,777 ms | – | – |
| Rocket.Chat · release after an edit | **1,172 ms** | 3,917 ms | – | – |
| Rocket.Chat · dev server start, warm cache | **666 ms** | 3,690 ms | – | – |
| Rocket.Chat · save to HMR update | **109 ms** | 231 ms | – | – |

</details>

[All results, memory and method](https://github.com/ananjaemin/rattlepack/tree/main/bench/apps) · Older runs: [rebuilds](bench/babel-speed.md), [watch mode](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

### Watch rebuilds in a minimal app

Time from saving a file to the minified iOS bundle on disk, including file watching. Each value is the median of 10 runs.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare"><img src="docs/benchmark.svg" alt="Median time from file save to rebuilt bundle. Editing the app entry takes 4.9 ms with Rattlepack, 427 ms with Metro and 3,399 ms with Re.Pack. Importing lodash-es for the first time takes 78 ms, 2,766 ms and 4,702 ms." width="100%"></a></p>

| After saving | Rattlepack | Metro 0.87.2 | Re.Pack 5.5.1 | vs Metro |
|---|---:|---:|---:|---:|
| Edit the app entry | **4.9 ms** | 427 ms | 3,399 ms | 87× |
| First import of lodash-es | **78 ms** | 2,766 ms | 4,702 ms | 35× |
| Remove that import | **5.3 ms** | 399 ms | 3,688 ms | 75× |
| Add it back | **51 ms** | 492 ms | 4,501 ms | 9.7× |

Measured on an M1 Max with React Native 0.88.2 and Node 24.22.1. Rattlepack and Metro used three workers, and Re.Pack used its defaults. Initial builds, HMR, Hermes and device refresh are excluded. Metro times varied widely between runs. [All samples and how to reproduce them](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)

### Bundle size

The full Rocket.Chat JS bundle is about 14% smaller than Metro’s. After Hermes compilation the difference is 6%, or 3% without debug information (`-g0`).

<details>
<summary>Sizes in bytes for each platform</summary>

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 9,695,947 | −14.5% |
| iOS · Hermes | 14,572,251 | 13,755,910 | −5.6% |
| iOS · Hermes -g0 | 12,095,680 | 11,731,872 | −3.0% |
| Android · JS | 11,355,861 | 9,709,933 | −14.5% |
| Android · Hermes | 14,604,514 | 13,793,737 | −5.6% |
| Android · Hermes -g0 | 12,122,384 | 11,765,632 | −2.9% |

Both tools use the same Hermes flags per row. A JS VM with mocked native modules verified app registration and one gesture worklet. The app was not run on a device.

</details>

[Rocket.Chat](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## Usage

Replace `npx rattlepack` with `pnpm exec rattlepack` or `yarn rattlepack` if you use another package manager.

### Use it with the React Native CLI

Add the commands to your app, and `react-native start`, `run-ios`, `run-android` and native release builds use Rattlepack instead of Metro.

```js
// react-native.config.js
module.exports = {
  commands: require('rattlepack/commands.cjs'),
};
```

```sh
# ios/.xcode.env
export CLI_PATH="$PROJECT_DIR/../node_modules/react-native/cli.js"
```

Gradle needs no change by default. See [setup details and how to switch back](docs/react-native-cli.md).

### Build production bundles

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

| Option | Effect |
|---|---|
| `--watch` | Rebuild on save. Only the edited modules are compiled, also with `--map` and `--assets`. |
| `--engine metro` | Use the app’s own Metro 0.87.x or 0.88.x and its configuration. The default engine ignores Metro configuration. |
| `--babel` | Run the project’s Babel configuration, which is ignored by default. |
| `--worklets` | Build Worklets in bundle mode. This also enables Babel. |
| `--hbc-map FILE` | Write a source map for the bytecode. Use it with `--hbc FILE` and `--map FILE`. |
| `--hbc-compact` | Omit Hermes debug information. Use it with `--hbc FILE`. |
| `--watch-folder DIR` | Watch a directory outside the app root. |
| `--workers 1…16` | Set the number of transform workers. |
| `--no-minify` | Keep the JS readable. |

Put import aliases, source extensions, watch folders and polyfills in [`rattlepack.json`](docs/config.md).

### Analyze a workspace

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

The last command assumes a `packages` directory next to the app. The graph comes from source code, so it can include dead branches and miss dependencies that transforms add.

## Status and limits

0.7.0-alpha.0 is a public preview, tested with Node.js 24, React Native 0.88.2 and 0.89.1, and Metro 0.87.2 and 0.88.2.

- The React Native 0.89.1 template was checked on an iOS simulator and an Android emulator: release rendering, and component state after an HMR update. The release build was also launched on an Android phone. No iPhone has been checked.
- [Rocket.Chat](docs/compatibility.md#rocketchat), an app of 5,800 modules, passes 65 of its 76 Android tests on an emulator. The guide lists why the others did not. Push notifications and touch on iOS were not checked.
- The dev server ignores your project’s Babel configuration unless you [pass `--babel`](docs/hot.md#babel-and-worklets).
- [Expo apps](docs/expo.md) work in debug and release builds, without Expo Go, `expo-dev-client` and EAS Update.
- Custom Metro serializers are not supported.
- [Setup](scripts/setup.sh) downloads a community Rattle compiler and runtime and checks their SHA-256 digests. The native binary is built with `--unproved`, so it carries no formal guarantee.
- Use Rattlepack only with projects you trust. Builds and HMR run project code.

## Documentation

| Topic | Guides |
|---|---|
| Native core | [CLI, resolver and FileMap](docs/reference.md) · [Graph invariants and proofs](docs/invariants.md) |
| Incremental builds | [Daemon and deltas](graph/daemon.md) · [Multi-root watching](docs/watch.md) · [Babel cache](docs/babel-cache.md) |
| More benchmarks | [Resolver](bench/README.md) · [Graph](bench/graph.md) · [Incremental updates](bench/incremental.md) · [100k-node scale test](bench/scale.md) |
| Setup | [React Native CLI](docs/react-native-cli.md) · [Expo](docs/expo.md) · [NativeWind](docs/nativewind.md) · [Crash reports](docs/crash-reports.md) · [rattlepack.json](docs/config.md) |
| Compatibility | [Supported versions](docs/support.md) · [Transforms and HMR](docs/hot.md) · [Differences from Metro](docs/metro.md) · [Libraries](docs/compatibility.md) · [Bundle parity](bench/bundle.md) |
| Project | [Release notes](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) |

## Develop from source

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

`npm run test:rn` runs the integration suite in a temporary React Native app, and `npm run test:expo` compares a temporary Expo app with Expo's own build.

## License

[MIT](LICENSE)
