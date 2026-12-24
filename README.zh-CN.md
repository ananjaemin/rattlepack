<p align="center"><img src="docs/banner.webp" alt="Rattlepack" width="100%"></p>

<p align="center"><b>面向 Apple 芯片的 React Native 构建工具，无需加载 Metro 即可打包和热更新</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/rattlepack"><img src="https://img.shields.io/npm/v/rattlepack/alpha?style=flat-square&labelColor=0c1222&color=1a9c7b&label=npm" alt="npm 0.8.0-alpha.0"></a>
  <a href="#现状与限制"><img src="https://img.shields.io/badge/macOS_13%2B-arm64-1a9c7b?style=flat-square&labelColor=0c1222" alt="macOS 13+ arm64"></a>
  <a href="#现状与限制"><img src="https://img.shields.io/badge/React_Native-0.88_%7C_0.89-1a9c7b?style=flat-square&labelColor=0c1222" alt="React Native 0.88 and 0.89"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a9c7b?style=flat-square&labelColor=0c1222" alt="MIT license"></a>
</p>

<p align="center"><a href="#快速开始">快速开始</a> · <a href="#基准测试">基准测试</a> · <a href="#使用方法">使用方法</a> · <a href="#现状与限制">现状与限制</a> · <a href="#文档">文档</a></p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

Rattlepack 可以构建 iOS 和 Android 包、提供本地热更新（HMR），并分析 monorepo 的依赖图。模块解析器、依赖图核心和链接器是用 Rattle 编写的原生代码，应用代码由 SWC 并行转换。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/apps.svg" alt="Rattlepack、Metro 和 Metro + SWC 在三个 iOS 应用中的耗时中位数。修改后的发布构建：React Native 模板中 Rattlepack 357 ms，Metro 1,052 ms；Expo 中为 736 ms 和 1,937 ms；Rocket.Chat 中为 1,168 ms 和 3,739 ms。开发服务器启动和 HMR 更新也比 Metro 快。" width="100%"></a></p>

- **快速重新构建。** watch 模式只转换变更的文件并重新链接，添加或删除导入时也是如此。
- **本地热更新。** 开发服务器通过 WebSocket 发送变更的模块，由 React Refresh 更新可替换的组件。
- **生产构建。** 一条命令即可生成压缩后的 JS、source map、资源和 Hermes 字节码。
- **按需使用 Babel。** 构建和开发服务器可以运行项目的 Babel 插件、Reanimated 和 Worklets，并缓存结果供后续构建使用。
- **工作区分析。** 跨包追踪导入，查找循环依赖和受变更影响的模块。
- **经过证明的依赖图规则。** [依赖图和重新链接的部分性质](docs/invariants.md)已用 Rattle 证明。证明不涵盖编译后的二进制文件。

## 快速开始

需要一台运行 macOS 13 或更高版本的 Apple 芯片 Mac。在 React Native 应用根目录安装即可。软件包已包含原生二进制文件，无需编译。

```sh
npm install -D rattlepack@alpha
npx rattlepack doctor
```

<details>
<summary>使用 pnpm 或 Yarn</summary>

**pnpm**

```sh
pnpm add -D rattlepack@alpha
pnpm exec rattlepack doctor
```

**Yarn**（需要 `node-modules` 或 `pnpm` 链接器）

```sh
yarn add -D rattlepack@alpha
yarn rattlepack doctor
```

</details>

然后在 `index.js` 所在目录启动开发服务器。

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

在开发客户端中加载 `http://127.0.0.1:8081/index.bundle?platform=ios`，然后修改一个组件。Android 使用 `platform=android`。模拟器通过 `10.0.2.2:8081` 访问服务器；USB 连接的真机需要运行 `adb reverse tcp:8081 tcp:8081`。要从同一 Wi-Fi 下的手机访问，请添加 [`--lan`](docs/hot.md#devices-on-the-network)。依赖变化可能会重新加载整个应用。详见 [HMR 的工作方式](docs/hot.md)。

## 基准测试

### 真实应用

在 iOS 上测量了 React Native 模板、Expo 默认应用和包含 5,921 个模块的 [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative) 的发布构建和开发服务器。Metro + SWC 是使用 [react-native-swc](https://github.com/oblador/react-native-swc) 的 Metro，用来显示仅替换 Babel 的效果。

以下为 0.8.0-alpha.0 在同时运行其他任务的 M1 Max 上测量 5 次的中位数。发布构建包含 source map 和资源，不包含 Hermes。开发服务器计时到收到第一个包为止，HMR 计时到客户端收到更新为止。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/first-build.svg" alt="无缓存的首次发布构建。模板：Rattlepack 0.9 秒，Metro 3.9 秒，Metro + SWC 1.8 秒。Expo：2.6 秒、8.5 秒和 3.4 秒。Rocket.Chat：Rattlepack 11.7 秒，Metro 19.1 秒。" width="100%"></a></p>

- **每个文件只运行真正会改动其代码的 Babel 插件。** 其余由 SWC 处理。Expo 的首次构建时间约为 Metro 的三分之一，Rocket.Chat 约为 60%。
- **无缓存时，Metro + SWC 更快生成 Expo 的第一个开发包**（2.0 秒，Rattlepack 为 2.5 秒）。但它不运行该应用启用的 React Compiler，也无法构建 Rocket.Chat。
- **首次构建模板时，[Rollipop](https://github.com/rollipop-dev/rollipop) 更快**（0.69 秒，Rattlepack 为 0.90 秒），CPU 时间和内存占用也最低。我们只用模板测量了 Rollipop。


<details>
<summary>全部耗时</summary>

| 应用和任务 | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| 模板 · 发布构建，无缓存 | 897 ms | 3,911 ms | 1,842 ms | **694 ms** |
| 模板 · 修改后的发布构建 | **357 ms** | 1,052 ms | 1,010 ms | 681 ms |
| 模板 · 启动开发服务器，有缓存 | **353 ms** | 1,082 ms | 1,139 ms | 1,109 ms |
| 模板 · 保存到 HMR 更新 | **3.9 ms** | 122 ms | 106 ms | 73 ms |
| Expo · 发布构建，无缓存 | **2,641 ms** | 8,528 ms | 3,388 ms | – |
| Expo · 修改后的发布构建 | **736 ms** | 1,937 ms | 1,889 ms | – |
| Expo · 启动开发服务器，有缓存 | **381 ms** | 1,329 ms | 1,140 ms | – |
| Expo · 保存到 HMR 更新 | **18.5 ms** | 108 ms | 91.5 ms | – |
| Rocket.Chat · 发布构建，无缓存 | **11,724 ms** | 19,126 ms | – | – |
| Rocket.Chat · 修改后的发布构建 | **1,168 ms** | 3,739 ms | – | – |
| Rocket.Chat · 启动开发服务器，有缓存 | **673 ms** | 3,821 ms | – | – |
| Rocket.Chat · 保存到 HMR 更新 | **104 ms** | 217 ms | – | – |

</details>

[全部结果、内存和测量方法](https://github.com/ananjaemin/rattlepack/tree/main/bench/apps) · 以前的测量：[重新构建](bench/babel-speed.md)、[watch 模式](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

### 最小应用的 watch 重新构建

从保存文件到压缩后的 iOS 包写入磁盘的时间，包括文件监听延迟。每个数值为 10 次运行的中位数。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare"><img src="docs/benchmark.svg" alt="从保存文件到重新生成包的耗时中位数。修改应用入口：Rattlepack 4.9 ms，Metro 427 ms，Re.Pack 3,399 ms。首次导入 lodash-es：分别为 78 ms、2,766 ms 和 4,702 ms。" width="100%"></a></p>

| 保存的变更 | Rattlepack | Metro 0.87.2 | Re.Pack 5.5.1 | 相比 Metro |
|---|---:|---:|---:|---:|
| 修改应用入口 | **4.9 ms** | 427 ms | 3,399 ms | 87× |
| 首次导入 lodash-es | **78 ms** | 2,766 ms | 4,702 ms | 35× |
| 删除该导入 | **5.3 ms** | 399 ms | 3,688 ms | 75× |
| 重新添加 | **51 ms** | 492 ms | 4,501 ms | 9.7× |

测试环境为 M1 Max、React Native 0.88.2 和 Node 24.22.1。Rattlepack 和 Metro 使用 3 个 worker，Re.Pack 使用默认设置。不包括首次构建、HMR、Hermes 和设备刷新。Metro 各次运行的耗时波动较大。[全部数据与复现方法](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)

### 包大小

完整的 Rocket.Chat JS 包比 Metro 小约 12%。经 Hermes 编译后，差距为 5%，去掉调试信息（`-g0`）时为 3%。

<details>
<summary>各平台大小（字节）</summary>

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 9,930,002 | −12.4% |
| iOS · Hermes | 14,572,251 | 13,830,292 | −5.1% |
| iOS · Hermes -g0 | 12,095,680 | 11,692,260 | −3.3% |
| Android · JS | 11,355,861 | 9,945,760 | −12.4% |
| Android · Hermes | 14,604,514 | 13,884,048 | −4.9% |
| Android · Hermes -g0 | 12,122,384 | 11,741,636 | −3.1% |

每行中两个工具使用相同的 Hermes 选项。在模拟原生模块的 JS VM 中验证了应用注册和一个手势 Worklet，未在真机上运行。

</details>

[Rocket.Chat](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## 使用方法

如果使用其他包管理器，请将 `npx rattlepack` 替换为 `pnpm exec rattlepack` 或 `yarn rattlepack`。

### 与 React Native CLI 配合使用

在应用中注册命令后，`react-native start`、`run-ios`、`run-android` 以及原生发布构建都会使用 Rattlepack 代替 Metro。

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

Gradle 使用默认配置时无需修改。详见[配置说明以及如何切换回 Metro](docs/react-native-cli.md)。

### 构建生产包

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

| 选项 | 作用 |
|---|---|
| `--watch` | 保存后重新构建。即使使用 `--map` 和 `--assets`，也只编译修改过的模块。 |
| `--engine metro` | 使用应用自带的 Metro 0.87.x / 0.88.x 及其配置。默认引擎不读取 Metro 配置。 |
| `--babel` | 运行项目的 Babel 配置，默认不读取。 |
| `--worklets` | 以 bundle 模式构建 Worklets，同时启用 Babel。 |
| `--hbc-map FILE` | 输出字节码的 source map，需与 `--hbc FILE` 和 `--map FILE` 一起使用。 |
| `--hbc-compact` | 去除 Hermes 调试信息，需与 `--hbc FILE` 一起使用。 |
| `--watch-folder DIR` | 监听应用根目录之外的目录。 |
| `--workers 1…16` | 设置转换 worker 的数量。 |
| `--no-minify` | 不压缩 JS。 |

导入别名、源文件扩展名、监听目录和 polyfill 在 [`rattlepack.json`](docs/config.md) 中设置。

### 分析工作区

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最后一条命令假定应用旁边有 `packages` 目录。依赖图来自源代码，因此可能包含不会执行的分支，也可能缺少转换时添加的依赖。

## 现状与限制

0.8.0-alpha.0 是公开预览版，已在 Node.js 24、React Native 0.88.2 / 0.89.1 和 Metro 0.87.2 / 0.88.2 上测试。

- 已在 iOS 模拟器和 Android 模拟器上用 React Native 0.89.1 模板验证发布版界面，以及热更新后的组件状态保留。发布版也在一部 Android 手机上启动过。尚未在 iPhone 上验证。
- 约有 5,800 个模块的应用 [Rocket.Chat](docs/compatibility.md#rocketchat) 在模拟器上通过了 76 项 Android 测试中的 65 项。其余测试未通过的原因见指南。推送通知和 iOS 上的触摸操作尚未验证。
- 开发服务器只有在[指定 `--babel`](docs/hot.md#babel-and-worklets) 时才运行项目的 Babel 配置。
- [Expo 应用](docs/expo.md)可用于调试版和发布版构建，不支持 Expo Go、`expo-dev-client` 和 EAS Update。
- 不支持自定义 Metro 序列化器。
- npm 包中的原生二进制文件由社区版 Rattle 编译器使用 `--unproved` 构建，因此没有形式化保证。运行 `rattlepack setup --from-source` 会[下载该编译器](scripts/setup.sh)、校验 SHA-256 摘要，并在您的 Mac 上构建。
- 构建和热更新会执行项目代码，请仅用于可信项目。

## 文档

| 主题 | 指南 |
|---|---|
| 原生核心 | [CLI、解析器和 FileMap](docs/reference.md) · [依赖图不变量与证明](docs/invariants.md) |
| 增量构建 | [常驻进程与增量更新](graph/daemon.md) · [多目录监听](docs/watch.md) · [Babel 缓存](docs/babel-cache.md) |
| 更多基准测试 | [解析器](bench/README.md) · [依赖图](bench/graph.md) · [增量更新](bench/incremental.md) · [10 万节点规模测试](bench/scale.md) |
| 设置 | [React Native CLI](docs/react-native-cli.md) · [Expo](docs/expo.md) · [NativeWind](docs/nativewind.md) · [崩溃报告](docs/crash-reports.md) · [rattlepack.json](docs/config.md) |
| 兼容性 | [支持的版本](docs/support.md) · [代码转换与 HMR](docs/hot.md) · [与 Metro 的差异](docs/metro.md) · [第三方库](docs/compatibility.md) · [打包对比](bench/bundle.md) |
| 项目 | [发行说明](CHANGELOG.md) · [贡献指南](CONTRIBUTING.md) |

## 从源码开发

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

运行 `npm run test:rn` 可在临时 React Native 应用中执行集成测试。

## 许可证

[MIT](LICENSE)
