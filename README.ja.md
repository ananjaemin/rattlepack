<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

Apple Silicon 向けの React Native ビルドツールです。Rattle で実装したリゾルバーとリンカー、依存関係グラフを保持するデーモン、アプリコードの変換エンジン、ローカル HMR サーバーを提供します。

Metro を読み込まずに iOS と Android の初回バンドルを生成し、ローカル HMR を提供します。

**0.5.0-alpha.1 プレビュー** · macOS 13 以降（arm64）· Node.js 24、React Native 0.88.2 / 0.89.1、Metro 0.87.2 / 0.88.2 で動作確認済み

[リリースノート](CHANGELOG.md) · JS の増分ビルドでは `--map`、`--assets`、`--hbc` を省いて `--watch` を使います。小規模なローカル JS・TS のインポート変更では、既存のグラフを再利用してバンドルを再リンクします。

[グラフと増分ビルドの証明範囲](docs/invariants.md) · [Rocket.Chat benchmarks](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

## クイックスタート

React Native アプリのルートでパッケージマネージャーを一つ選んでください。インストールや更新の後に setup を一度実行します。Yarn では `node-modules` リンカーを使ってください。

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

[セットアップスクリプト](scripts/setup.sh)はコミュニティ版 Rattle の配布ファイルを 2 件ダウンロードし、SHA-256 を照合して `.darwin/` に保存します。ARM64 向けの実行ファイルは `--unproved` でリンクされ、形式検証による保証はありません。信頼できるプロジェクトでのみ使用してください。

## ローカルで HMR を使う

`index.js` のあるアプリのルートで実行します。以下の `npx rattlepack` は `pnpm exec rattlepack` または `yarn rattlepack` に置き換えられます。

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

開発用クライアントから `http://127.0.0.1:8081/index.bundle?platform=ios` を読み込み、コンポーネントを編集します。Android では `platform=android` を指定し、ホストのループバックポートに接続できるようポート転送を設定してください。

変更されたモジュールを WebSocket で送り、React Refresh が更新を受け入れられる範囲で差し替えます。依存関係が変わるとアプリ全体を再読み込みします。編集後のコンポーネントの状態保持と実機での描画は未検証です。開発ビルドでは React Hook のシグネチャを生成します。ローカルサーバーは対象プラットフォームのバンドルに含まれるアセットを配信します。デバッガー接続には未対応です。

[HMR](docs/hot.md) · `--watch-folder DIR`

## 本番用バンドルを生成する

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

既定の `--engine rattle` はネイティブリゾルバーと[リンカー](src/link.rt)、並列 SWC 変換、独自ランタイムを使います。Metro や Babel の設定は読み込みません。アプリの Metro 0.87.x / 0.88.x 設定を使うには `--engine metro` を指定します。カスタムシリアライザーは未対応です。

`--no-minify` · `--workers 1…16` · `--watch-folder DIR`

## 大規模なワークスペースを解析する

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最後の例はアプリと同じ階層に `packages` ディレクトリがある場合に使います。Hermes と Babel のワーカーが静的な依存関係を並列に抽出し、Rattle がパッケージのエクスポート解決、ディレクトリの索引作成、グラフ探索、循環検出、変更の影響範囲の特定を行います。

ソース解析用のグラフには実行されない分岐が含まれることがあり、変換時に追加される依存関係は反映されません。バンドル生成には変換後のグラフを使います。

## Babel の永続キャッシュ

Rocket.Chat のコードを変更せずに本番ビルドを繰り返した場合、中央値は iOS で Metro が 9,816 ms、Rattlepack が 230 ms、Android ではそれぞれ 7,894 ms と 218 ms でした。各条件で新しいプロセスを 3 回起動しました。

[測定方法](bench/babel-speed.md) · [キャッシュの制約](docs/babel-cache.md)

## 本番バンドルのサイズ

Rocket.Chat の `index.js` からアプリ全体をビルドしました。Rattlepack では Metro の読み込みを禁止し、各行で同じ Hermes オプションを使用しました。

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 10,275,679 | −9.4% |
| iOS · Hermes | 14,572,251 | 14,006,805 | −3.9% |
| iOS · Hermes -g0 | 12,095,680 | 11,747,572 | −2.9% |
| Android · JS | 11,355,861 | 10,294,515 | −9.3% |
| Android · Hermes | 14,604,514 | 14,040,343 | −3.9% |
| Android · Hermes -g0 | 12,122,384 | 11,775,308 | −2.9% |

ネイティブモジュールを模擬した JS 環境でアプリ登録とジェスチャー用 Worklet 1 件を検証しました。実機動作は未検証です。このアプリには `--worklets` を使用し、Hermes のデバッグ情報を省くには `--hbc-compact` を追加します。

[Rocket.Chat · 0.4.0](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## ソースから開発する

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

## 関連ドキュメント

- [CLI と FileMap](docs/reference.md) · [常駐デーモンと差分更新](graph/daemon.md) · [複数ディレクトリの監視](docs/watch.md)
- [グラフの検証方法](docs/invariants.md) · [差分更新の測定](bench/incremental.md) · [10 万ノードと 20 パッケージの負荷テスト](bench/scale.md)
- [モジュール解決の測定](bench/README.md) · [ソースグラフの測定](bench/graph.md) · [開発とテストの手引き](CONTRIBUTING.md)

このリポジトリは公開プレビューで、ライセンスは未設定です。コンパイラーのバイナリやサンプルアプリ本体は同梱していません。

`npm run test:rn` で一時的な React Native アプリを使った統合テストを実行できます。

[MIT](LICENSE)
