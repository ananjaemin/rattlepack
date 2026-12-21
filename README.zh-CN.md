<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <b>简体中文</b> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

面向 Apple 芯片 Mac 的 React Native 构建工具。Rattlepack 用 Rattle 实现了原生模块解析器和带校验的链接器，支持增量依赖图分析、应用代码转换和本地模块热替换（HMR）。

**0.2.1 预览版** · macOS 13 及以上版本（arm64）· 已测试 Node.js 24、React Native 0.89.1 和 Metro 0.88.2

## 性能实测

在 Apple M1 Max 上使用 React Native 社区模板测试。下表为各项耗时的中位数，单位为毫秒，越低越好。

| 测试项 | Metro | Rattlepack |
|---|---:|---:|
| App.tsx 开发模式转换 | 5.836 | 0.877 |
| App.tsx 转换并压缩 | 8.378 | 0.978 |
| iOS 热更新消息送达 | 296.789 | 4.516 |
| Android 热更新消息送达 | 286.592 | 5.545 |
| iOS 生产构建 · JS | 616.22 | 592.25 |
| Android 生产构建 · JS | 579.49 | 577.30 |
| iOS 生产构建 · JS 与源码映射 | 569.59 | 521.43 |
| Android 生产构建 · JS 与源码映射 | 389.22 | 370.03 |

**首次加载**在这次热更新测试中较慢。iOS 首次请求耗时 4.53 秒（Metro 为 2.11 秒），Android 耗时 4.46 秒（Metro 为 0.92 秒）。每项只测了一次，缓存状态未统一。

- **转换**测量进程内单文件转换耗时，不含文件监听、模块解析或进程间通信。
- **热更新**从写入文件计时，到客户端收到并解码 WebSocket 消息为止，不含设备端应用更新和渲染。Metro 使用 Watchman，Rattlepack 直接监听本地文件。这台共享 Mac 上的事件延迟波动很大。
- **生产构建**在预热缓存后重复构建相同输入。两边都使用 Metro 的依赖图。Rattlepack 启用了应用转换引擎，处理了两个应用文件，并复用了上次校验过的链接结果和源码映射。

[查看测试方法和原始数据](bench/hot.md)。在此前的一轮测试中，Metro 生成 Android 包和源码映射的速度更快。建议在自己的项目中另测冷启动和依赖结构变更。

## 快速开始

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

[安装脚本](scripts/setup.sh)将社区版 Rattle 编译器和运行库下载到 `.darwin/`，并校验预先指定的 SHA-256 摘要。构建驱动使用基础 ARM64 后端和 `--unproved` 生成本地 Mach-O 可执行文件。此构建未经形式化证明，请仅用于可信项目。

## 启动本地热更新

将 `APP` 指向已安装依赖、包含 `index.js` 和 Metro 配置的应用目录。在 Rattlepack 仓库根目录运行以下命令。

```sh
APP=/absolute/path/to/mobile
./rattlepack start index.js --root "$APP" --port 8081
```

开发客户端需能访问主机的回环端口。iOS 加载 `http://127.0.0.1:8081/index.bundle?platform=ios`，Android 将参数改为 `platform=android`，并配置端口转发。

修改组件后，服务器通过 WebSocket 发送变更模块，由 React Native 在支持热更新的边界执行刷新。依赖结构变化时会重新加载应用。组件状态能否保留取决于刷新边界，尚未在真机上验证。开发构建会生成 React Hook 签名。本地服务器按平台提供当前包内的资源，暂不支持调试器连接。详见[转换与热更新支持范围](docs/hot.md)。

## 打包现有应用

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

入口路径相对于 `APP`，输出路径相对于当前工作目录。将源码映射放在 JS 包旁边，并为资源指定独立目录。`--watch` 监听应用目录、Metro 项目根目录和 `watchFolders`。输出文件应放在这些目录之外。修改配置或依赖后请重启。

- 默认生成压缩后的生产版 JS。可用 `--no-minify` 关闭压缩，用 `--workers` 指定 1 到 16 个工作进程。
- 默认使用 `--engine metro`。选择 `--engine rattle` 后，Rattlepack 使用 SWC 转换应用代码。Metro 0.88.x 负责解析依赖、回退转换、运行时补丁、模块封装和可选的源码映射。资源复制使用应用中的 React Native 社区 CLI 插件。
- [原生链接器](src/link.rt)校验字节长度、入口模块、模块引用和数字 ID 的唯一性，再按 ID 顺序输出。当前不支持自定义序列化器或非数字模块 ID。集成依赖 Metro 内部 API，切换构建流程前请先验证应用行为。

## 分析大型工作区

```sh
./rattlepack resolve react-native --from "$APP/index.js" --platform ios
./rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
./rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最后一条命令适用于应用目录旁有 `packages` 目录的工作区。Hermes 和 Babel 并行提取源码中以字面量指定的依赖。Rattle 按声明顺序解析包导出，建立目录索引，遍历依赖图，检测循环依赖，并沿反向依赖追踪受影响的模块。

源码依赖图可能包含未执行的分支，也可能缺少代码转换时注入的依赖。打包命令使用转换后的依赖图。

## 文档与验证

- [解析器、FileMap、Darwin 和依赖图命令](docs/reference.md) · [常驻进程与增量协议](graph/daemon.md)
- [多目录监听和错误恢复](docs/watch.md) · [原生依赖图的正确性验证](docs/invariants.md)
- [打包对比](bench/bundle.md) · [增量更新](bench/incremental.md) · [10 万个节点和 20 个包的规模测试](bench/scale.md)
- [解析请求回放](bench/README.md) · [源码依赖图基准](bench/graph.md) · [贡献指南与发布检查](CONTRIBUTING.md)

本仓库为私有仓库，尚未授予使用许可。仓库中不包含编译器二进制文件或示例应用源码。

运行 `npm run test:rn` 可用临时 React Native 应用执行集成测试。
