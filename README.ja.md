<p align="center"><img src="docs/banner.webp" alt="Rattlepack" width="100%"></p>

<p align="center"><b>Metro を読み込まずに React Native のバンドルと HMR を実現する Apple Silicon 向けビルドツール</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/rattlepack"><img src="https://img.shields.io/npm/v/rattlepack/alpha?style=flat-square&labelColor=0c1222&color=1a9c7b&label=npm" alt="npm 0.8.0-alpha.0"></a>
  <a href="#現状と制約"><img src="https://img.shields.io/badge/macOS_13%2B-arm64-1a9c7b?style=flat-square&labelColor=0c1222" alt="macOS 13+ arm64"></a>
  <a href="#現状と制約"><img src="https://img.shields.io/badge/React_Native-0.88_%7C_0.89-1a9c7b?style=flat-square&labelColor=0c1222" alt="React Native 0.88 and 0.89"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a9c7b?style=flat-square&labelColor=0c1222" alt="MIT license"></a>
</p>

<p align="center"><a href="#クイックスタート">クイックスタート</a> · <a href="#ベンチマーク">ベンチマーク</a> · <a href="#使い方">使い方</a> · <a href="#現状と制約">現状と制約</a> · <a href="#ドキュメント">ドキュメント</a></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.ko.md">한국어</a></p>

Rattlepack は iOS と Android のバンドル生成、ローカル HMR、モノレポの依存関係グラフの解析を行います。モジュールリゾルバー、グラフコア、リンカーは Rattle で書かれたネイティブコードで、アプリのコードは SWC が並列に変換します。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/apps.svg" alt="3 つの iOS アプリで測定した Rattlepack、Metro、Metro + SWC の中央値。編集後のリリースビルドは、React Native テンプレートで Rattlepack 357 ms、Metro 1,052 ms、Expo で 736 ms と 1,937 ms、Rocket.Chat で 1,168 ms と 3,739 ms。開発サーバーの起動と HMR 更新も Metro より高速。" width="100%"></a></p>

- **高速な再ビルド。** watch モードでは変更されたファイルだけを変換し、バンドルを再リンクします。インポートの追加や削除にも対応します。
- **ローカル HMR。** 開発サーバーが変更されたモジュールを WebSocket で送り、React Refresh が更新可能なコンポーネントを差し替えます。
- **本番用の出力。** 圧縮した JS、ソースマップ、アセット、Hermes バイトコードを 1 つのコマンドで生成します。
- **必要なときだけ Babel。** ビルドと開発サーバーでプロジェクトの Babel プラグイン、Reanimated、Worklets を実行し、結果をキャッシュして次のビルドで再利用します。
- **ワークスペース解析。** パッケージをまたぐインポートを追跡し、循環参照や変更の影響を受けるモジュールを見つけます。
- **証明済みのグラフ規則。** [グラフと再リンクの特定の性質](docs/invariants.md)を Rattle で証明しています。コンパイル後のバイナリは対象外です。

## クイックスタート

macOS 13 以降の Apple Silicon Mac が必要です。React Native アプリのルートでインストールしてください。ネイティブバイナリはパッケージに含まれているため、コンパイルは不要です。

```sh
npm install -D rattlepack@alpha
npx rattlepack doctor
```

<details>
<summary>pnpm または Yarn を使う</summary>

**pnpm**

```sh
pnpm add -D rattlepack@alpha
pnpm exec rattlepack doctor
```

**Yarn**（`node-modules` または `pnpm` リンカーが必要）

```sh
yarn add -D rattlepack@alpha
yarn rattlepack doctor
```

</details>

続いて、`index.js` のあるディレクトリで開発サーバーを起動します。

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

開発用クライアントで `http://127.0.0.1:8081/index.bundle?platform=ios` を読み込み、コンポーネントを編集してください。Android では `platform=android` を指定します。エミュレーターは `10.0.2.2:8081` でサーバーに接続し、USB 接続の実機では `adb reverse tcp:8081 tcp:8081` が必要です。同じ Wi-Fi 上のスマートフォンから接続するには [`--lan`](docs/hot.md#devices-on-the-network) を付けます。依存関係が変わると、アプリ全体が再読み込みされることがあります。詳しくは [HMR の仕組み](docs/hot.md)を参照してください。

## ベンチマーク

### 実際のアプリ

React Native テンプレート、Expo の標準アプリ、5,921 モジュールの [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative) で、iOS のリリースビルドと開発サーバーを測定しました。Metro + SWC は [react-native-swc](https://github.com/oblador/react-native-swc) を使う Metro で、Babel だけを置き換えた場合の効果を示します。

0.8.0-alpha.0 を、他の処理も動いている M1 Max で 5 回測定した中央値です。リリースにはソースマップとアセットを含み、Hermes は含みません。開発サーバーは最初のバンドルを受け取るまで、HMR はクライアントが更新を受け取るまでの時間です。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/first-build.svg" alt="キャッシュのない初回リリースビルド。テンプレートは Rattlepack 0.9 秒、Metro 3.9 秒、Metro + SWC 1.8 秒。Expo は 2.6 秒、8.5 秒、3.4 秒。Rocket.Chat は Rattlepack 11.7 秒、Metro 19.1 秒。" width="100%"></a></p>

- **ファイルごとに、コードを実際に変える Babel プラグインだけを実行します。** 残りは SWC が処理します。初回ビルドの時間は Expo で Metro の約 3 分の 1、Rocket.Chat で約 60% です。
- **キャッシュがない場合、Expo の最初の開発用バンドルは Metro + SWC の方が高速**です（2.0 秒、Rattlepack は 2.5 秒）。ただし、アプリで有効な React Compiler を実行しません。Rocket.Chat はビルドできません。
- **テンプレートの初回ビルドは [Rollipop](https://github.com/rollipop-dev/rollipop) の方が高速**で（0.69 秒、Rattlepack は 0.90 秒）、CPU 時間とメモリ使用量も最小です。Rollipop はテンプレートでのみ測定しました。


<details>
<summary>すべての時間</summary>

| アプリと作業 | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| テンプレート · リリース、キャッシュなし | 897 ms | 3,911 ms | 1,842 ms | **694 ms** |
| テンプレート · 編集後のリリース | **357 ms** | 1,052 ms | 1,010 ms | 681 ms |
| テンプレート · 開発サーバーの起動、キャッシュあり | **353 ms** | 1,082 ms | 1,139 ms | 1,109 ms |
| テンプレート · 保存から HMR 更新まで | **3.9 ms** | 122 ms | 106 ms | 73 ms |
| Expo · リリース、キャッシュなし | **2,641 ms** | 8,528 ms | 3,388 ms | – |
| Expo · 編集後のリリース | **736 ms** | 1,937 ms | 1,889 ms | – |
| Expo · 開発サーバーの起動、キャッシュあり | **381 ms** | 1,329 ms | 1,140 ms | – |
| Expo · 保存から HMR 更新まで | **18.5 ms** | 108 ms | 91.5 ms | – |
| Rocket.Chat · リリース、キャッシュなし | **11,724 ms** | 19,126 ms | – | – |
| Rocket.Chat · 編集後のリリース | **1,168 ms** | 3,739 ms | – | – |
| Rocket.Chat · 開発サーバーの起動、キャッシュあり | **673 ms** | 3,821 ms | – | – |
| Rocket.Chat · 保存から HMR 更新まで | **104 ms** | 217 ms | – | – |

</details>

[すべての結果、メモリ、測定方法](https://github.com/ananjaemin/rattlepack/tree/main/bench/apps) · 以前の測定：[再ビルド](bench/babel-speed.md)、[watch モード](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

### 最小構成アプリの watch 再ビルド

ファイルを保存してから、圧縮済みの iOS バンドルがディスクに書き込まれるまでの時間です。ファイル監視の遅延を含み、各値は 10 回の中央値です。

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare"><img src="docs/benchmark.svg" alt="ファイル保存からバンドル再生成までの時間の中央値。アプリのエントリー編集は Rattlepack 4.9 ms、Metro 427 ms、Re.Pack 3,399 ms。lodash-es の初回インポートはそれぞれ 78 ms、2,766 ms、4,702 ms。" width="100%"></a></p>

| 保存した変更 | Rattlepack | Metro 0.87.2 | Re.Pack 5.5.1 | Metro 比 |
|---|---:|---:|---:|---:|
| アプリのエントリーを編集 | **4.9 ms** | 427 ms | 3,399 ms | 87× |
| lodash-es を初めてインポート | **78 ms** | 2,766 ms | 4,702 ms | 35× |
| そのインポートを削除 | **5.3 ms** | 399 ms | 3,688 ms | 75× |
| 再び追加 | **51 ms** | 492 ms | 4,501 ms | 9.7× |

M1 Max、React Native 0.88.2、Node 24.22.1 で測定しました。Rattlepack と Metro はワーカー 3 個、Re.Pack は既定の設定です。初回ビルド、HMR、Hermes、実機の更新は含みません。Metro の時間は実行ごとのばらつきが大きくなりました。[全測定値と再現方法](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)

### バンドルサイズ

Rocket.Chat 全体の JS バンドルは Metro より約 12% 小さくなります。Hermes でコンパイルした後の差は 5%、デバッグ情報を除く `-g0` では 3% です。

<details>
<summary>プラットフォーム別のサイズ（バイト）</summary>

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 9,930,002 | −12.4% |
| iOS · Hermes | 14,572,251 | 13,830,292 | −5.1% |
| iOS · Hermes -g0 | 12,095,680 | 11,692,260 | −3.3% |
| Android · JS | 11,355,861 | 9,945,760 | −12.4% |
| Android · Hermes | 14,604,514 | 13,884,048 | −4.9% |
| Android · Hermes -g0 | 12,122,384 | 11,741,636 | −3.1% |

各行で両ツールに同じ Hermes オプションを使用しました。ネイティブモジュールを模擬した JS VM でアプリ登録とジェスチャー用 Worklet 1 件を確認しました。実機では実行していません。

</details>

[Rocket.Chat](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## 使い方

別のパッケージマネージャーを使う場合は、`npx rattlepack` を `pnpm exec rattlepack` または `yarn rattlepack` に置き換えてください。

### React Native CLI と組み合わせて使う

アプリにコマンドを登録すると、`react-native start`、`run-ios`、`run-android` とネイティブのリリースビルドが Metro の代わりに Rattlepack を使います。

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

Gradle は既定の設定なら変更不要です。[設定の詳細と Metro に戻す方法](docs/react-native-cli.md)を参照してください。

### 本番用バンドルを生成する

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

| オプション | 動作 |
|---|---|
| `--watch` | 保存するたびに再ビルドします。`--map` や `--assets` を付けても、編集したモジュールだけをコンパイルします。 |
| `--engine metro` | アプリの Metro 0.87.x / 0.88.x とその設定を使います。既定のエンジンは Metro の設定を読み込みません。 |
| `--babel` | プロジェクトの Babel 設定を実行します。既定では読み込みません。 |
| `--worklets` | Worklets をバンドルモードでビルドします。Babel も有効になります。 |
| `--hbc-map FILE` | バイトコード用のソースマップを出力します。`--hbc FILE` と `--map FILE` と併用します。 |
| `--hbc-compact` | Hermes のデバッグ情報を省きます。`--hbc FILE` と併用します。 |
| `--watch-folder DIR` | アプリのルート外にあるディレクトリを監視します。 |
| `--workers 1…16` | 変換ワーカーの数を指定します。 |
| `--no-minify` | JS を圧縮しません。 |

インポートのエイリアス、ソースの拡張子、監視するディレクトリ、ポリフィルは [`rattlepack.json`](docs/config.md) で設定します。

### ワークスペースを解析する

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最後のコマンドは、アプリと同じ階層に `packages` ディレクトリがあることを前提とします。グラフはソースコードから作るため、実行されない分岐を含んだり、変換時に追加される依存関係が抜けたりすることがあります。

## 現状と制約

0.8.0-alpha.0 は公開プレビューです。Node.js 24、React Native 0.88.2 / 0.89.1、Metro 0.87.2 / 0.88.2 で動作を確認しています。

- React Native 0.89.1 テンプレートのリリース画面と、HMR 更新後のコンポーネントの状態保持を iOS シミュレーターと Android エミュレーターで確認しました。リリースビルドは Android スマートフォンでも起動しました。iPhone では未検証です。
- 約 5,800 モジュールのアプリ [Rocket.Chat](docs/compatibility.md#rocketchat) は、エミュレーターで Android テスト 76 件中 65 件に合格します。残りが失敗した理由はガイドに記載しています。プッシュ通知と iOS でのタッチ操作は確認していません。
- 開発サーバーは [`--babel` を指定したとき](docs/hot.md#babel-and-worklets)だけプロジェクトの Babel 設定を実行します。
- [Expo アプリ](docs/expo.md)はデバッグビルドとリリースビルドで動作します。Expo Go、`expo-dev-client`、EAS Update には対応していません。
- Metro のカスタムシリアライザーには対応していません。
- npm パッケージのネイティブバイナリは、コミュニティ版の Rattle コンパイラーで `--unproved` を付けてビルドしているため、形式的な保証はありません。`rattlepack setup --from-source` を実行すると、[このコンパイラーをダウンロード](scripts/setup.sh)して SHA-256 を照合し、手元の Mac でビルドします。
- ビルドと HMR ではプロジェクトのコードが実行されます。信頼できるプロジェクトでのみ使用してください。

## ドキュメント

| トピック | ガイド |
|---|---|
| ネイティブコア | [CLI、リゾルバー、FileMap](docs/reference.md) · [グラフの不変条件と証明](docs/invariants.md) |
| 増分ビルド | [デーモンと差分更新](graph/daemon.md) · [複数ディレクトリの監視](docs/watch.md) · [Babel キャッシュ](docs/babel-cache.md) |
| その他のベンチマーク | [リゾルバー](bench/README.md) · [グラフ](bench/graph.md) · [増分更新](bench/incremental.md) · [10 万ノードの負荷テスト](bench/scale.md) |
| 設定 | [React Native CLI](docs/react-native-cli.md) · [Expo](docs/expo.md) · [NativeWind](docs/nativewind.md) · [クラッシュレポート](docs/crash-reports.md) · [rattlepack.json](docs/config.md) |
| 互換性 | [対応バージョン](docs/support.md) · [変換と HMR](docs/hot.md) · [Metro との違い](docs/metro.md) · [ライブラリ](docs/compatibility.md) · [バンドルの比較](bench/bundle.md) |
| プロジェクト | [リリースノート](CHANGELOG.md) · [コントリビューション](CONTRIBUTING.md) |

## ソースから開発する

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

`npm run test:rn` で、一時的な React Native アプリを使った統合テストを実行できます。

## ライセンス

[MIT](LICENSE)
