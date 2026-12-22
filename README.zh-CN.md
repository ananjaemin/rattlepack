<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

面向 Apple 芯片 Mac 的 React Native 构建工具。Rattlepack 用 Rattle 实现了原生模块解析器和带校验的链接器，支持增量依赖图分析、应用代码转换和本地模块热替换（HMR）。

无需加载 Metro 即可生成 iOS 和 Android 初始包并提供本地热更新。

**0.5.0-alpha.1 预览版** · macOS 13 及以上版本（arm64）· 已测试 Node.js 24、React Native 0.88.2 / 0.89.1 和 Metro 0.87.2 / 0.88.2

[发行说明](CHANGELOG.md) · 使用 `--watch` 进行 JS 增量构建时，请省略 `--map`、`--assets` 和 `--hbc`。对本地 JS 和 TS 导入的小范围修改会复用现有依赖图并重新链接。

[依赖图与增量构建的证明范围](docs/invariants.md) · [Rocket.Chat benchmarks](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

## 快速开始

在 React Native 应用根目录选择一种包管理器。安装或升级后运行一次 setup。Yarn 用户请使用 `node-modules` 链接器。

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

[安装脚本](scripts/setup.sh)将社区版 Rattle 编译器和运行库下载到 `.darwin/`，并校验预先指定的 SHA-256 摘要。构建驱动使用基础 ARM64 后端和 `--unproved` 生成本地 Mach-O 可执行文件。此构建未经形式化证明，请仅用于可信项目。

## 启动本地热更新

在包含 `index.js` 的应用根目录运行。下文的 `npx rattlepack` 可替换为 `pnpm exec rattlepack` 或 `yarn rattlepack`。

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

开发客户端需能访问主机的回环端口。iOS 加载 `http://127.0.0.1:8081/index.bundle?platform=ios`，Android 将参数改为 `platform=android`，并配置端口转发。

修改组件后，服务器通过 WebSocket 发送变更模块，由 React Native 在支持热更新的边界执行刷新。依赖结构变化时会重新加载应用。组件状态能否保留取决于刷新边界，尚未在真机上验证。开发构建会生成 React Hook 签名。本地服务器按平台提供当前包内的资源，暂不支持调试器连接。详见[转换与热更新支持范围](docs/hot.md)。

[HMR](docs/hot.md) · `--watch-folder DIR`

## 打包现有应用

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

默认的 `--engine rattle` 使用原生解析器和[链接器](src/link.rt)、并行 SWC 转换及自有运行时，不读取 Metro 或 Babel 配置。需要沿用应用的 Metro 0.87.x / 0.88.x 配置时可指定 `--engine metro`。暂不支持自定义序列化器。

`--no-minify` · `--workers 1…16` · `--watch-folder DIR`

## 分析大型工作区

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最后一条命令适用于应用目录旁有 `packages` 目录的工作区。Hermes 和 Babel 并行提取源码中以字面量指定的依赖。Rattle 按声明顺序解析包导出，建立目录索引，遍历依赖图，检测循环依赖，并沿反向依赖追踪受影响的模块。

源码依赖图可能包含未执行的分支，也可能缺少代码转换时注入的依赖。打包命令使用转换后的依赖图。

## Babel 持久化缓存

在 Rocket.Chat 源码未变的情况下重新构建生产包，iOS 上 Metro 和 Rattlepack 的耗时中位数分别为 9,816 ms 和 230 ms，Android 上分别为 7,894 ms 和 218 ms。每组均使用新进程测量三次。

[测量方法](bench/babel-speed.md) · [缓存限制](docs/babel-cache.md)

## 生产包大小

从 Rocket.Chat 的 `index.js` 构建完整应用。Rattlepack 禁止加载 Metro，每行使用相同的 Hermes 选项。

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 10,275,679 | −9.4% |
| iOS · Hermes | 14,572,251 | 14,006,805 | −3.9% |
| iOS · Hermes -g0 | 12,095,680 | 11,747,572 | −2.9% |
| Android · JS | 11,355,861 | 10,294,515 | −9.3% |
| Android · Hermes | 14,604,514 | 14,040,343 | −3.9% |
| Android · Hermes -g0 | 12,122,384 | 11,775,308 | −2.9% |

在模拟原生模块的 JS 环境中验证了应用注册和一个手势 Worklet，尚未验证真机行为。此应用需要 `--worklets`，添加 `--hbc-compact` 可去除 Hermes 调试信息。

[Rocket.Chat · 0.4.0](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## 从源码开发

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

## 文档与验证

- [解析器、FileMap、Darwin 和依赖图命令](docs/reference.md) · [常驻进程与增量协议](graph/daemon.md)
- [多目录监听和错误恢复](docs/watch.md) · [原生依赖图的正确性验证](docs/invariants.md)
- [打包对比](bench/bundle.md) · [增量更新](bench/incremental.md) · [10 万个节点和 20 个包的规模测试](bench/scale.md)
- [解析请求回放](bench/README.md) · [源码依赖图基准](bench/graph.md) · [贡献指南与发布检查](CONTRIBUTING.md)

本仓库为公开预览版，尚未授予使用许可。仓库中不包含编译器二进制文件或示例应用源码。

运行 `npm run test:rn` 可用临时 React Native 应用执行集成测试。

[MIT](LICENSE)
