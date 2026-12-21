<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <b>日本語</b> · <a href="README.ko.md">한국어</a></p>

# Rattlepack

Apple Silicon 向けの React Native ビルドツールです。Rattle で実装したリゾルバーとリンカー、依存関係グラフを保持するデーモン、アプリコードの変換エンジン、ローカル HMR サーバーを提供します。

**0.2.1 プレビュー** · macOS 13 以降（arm64）· Node.js 24、React Native 0.89.1、Metro 0.88.2 で動作確認済み

## ベンチマーク

Apple M1 Max 上で React Native の公式コミュニティテンプレートを使って測定した処理時間の中央値です。単位はミリ秒で、値が小さいほど高速です。

| 処理 | Metro（ms） | Rattlepack（ms） |
|---|---:|---:|
| App.tsx の変換（開発用） | 5.836 | 0.877 |
| App.tsx の変換（圧縮あり） | 8.378 | 0.978 |
| iOS の HMR 通知 | 296.789 | 4.516 |
| Android の HMR 通知 | 286.592 | 5.545 |
| iOS の本番用 JS | 616.22 | 592.25 |
| Android の本番用 JS | 579.49 | 577.30 |
| iOS の本番用 JS とソースマップ | 569.59 | 521.43 |
| Android の本番用 JS とソースマップ | 389.22 | 370.03 |

**初回読み込み**は HMR 測定時に Rattlepack の方が遅く、iOS では 4.53 秒（Metro は 2.11 秒）、Android では 4.46 秒（Metro は 0.92 秒）でした。各 1 回の測定で、キャッシュの状態は統一していません。

- **変換**はワーカー内の処理のみを測定しました。ファイル監視、モジュール解決、プロセス間通信は含みません。
- **HMR** はファイルの書き込みから WebSocket メッセージの受信・デコードまでを測定しました。端末での更新適用や描画は含みません。Metro は Watchman、Rattlepack は独自のファイル監視を使います。共有マシンでは通知の遅延に大きなばらつきがありました。
- **本番ビルド**はキャッシュを温めた後、同じ入力で繰り返し測定しました。両者とも Metro のグラフを使い、Rattlepack はアプリの 2 ファイルを変換して、検証済みのリンク結果とソースマップを再利用しました。以前の測定では Android のソースマップ付きビルドで Metro の方が高速でした。

[測定方法と生データ](bench/hot.md) · [キャッシュ条件ごとの比較](bench/bundle.md)

## クイックスタート

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

[セットアップスクリプト](scripts/setup.sh)はコミュニティ版 Rattle の配布ファイルを 2 件ダウンロードし、SHA-256 を照合して `.darwin/` に保存します。ARM64 向けの実行ファイルは `--unproved` でリンクされ、形式検証による保証はありません。信頼できるプロジェクトでのみ使用してください。

## ローカルで HMR を使う

依存パッケージをインストール済みの React Native アプリを用意します。`APP` には `index.js` と Metro 設定があるディレクトリを指定します。

```sh
APP=/absolute/path/to/mobile
./rattlepack start index.js --root "$APP" --port 8081
```

開発用クライアントから `http://127.0.0.1:8081/index.bundle?platform=ios` を読み込み、コンポーネントを編集します。Android では `platform=android` を指定し、ホストのループバックポートに接続できるようポート転送を設定してください。

変更されたモジュールを WebSocket で送り、React Refresh が更新を受け入れられる範囲で差し替えます。依存関係が変わるとアプリ全体を再読み込みします。編集後のコンポーネントの状態保持と実機での描画は未検証です。開発ビルドでは React Hook のシグネチャを生成します。ローカルサーバーは対象プラットフォームのバンドルに含まれるアセットを配信します。デバッガー接続には未対応です。

## 本番用バンドルを生成する

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

エントリーファイルは `APP`、出力先はコマンドの実行ディレクトリが基準です。`--watch` を使う場合は、アプリ、Metro のプロジェクトルート、`watchFolders` の外に出力してください。設定や依存パッケージを変更したら再起動します。

| オプション | 動作 |
|---|---|
| `--engine metro` | 既定の変換経路です。独自の Babel プラグインを使うアプリに適しています。 |
| `--engine rattle` | SWC を使ってアプリコードを変換します。外部パッケージや一部の構文は Metro に処理を委ねます。 |
| `--no-minify` | 既定で有効な JS の圧縮を無効にします。 |
| `--workers 1` ～ `--workers 16` | ワーカー数を指定します。 |

Metro 0.88.x がモジュール解決やポリフィル、ラッパー、ソースマップ生成を担います。[Rattle のリンカー](src/link.rt)はバイト長、エントリーの存在、参照先、数値 ID の一意性を検査し、ID 順に出力します。カスタムシリアライザーと数値以外のモジュール ID は未対応です。[変換と HMR の対応範囲](docs/hot.md)もご確認ください。

## 大規模なワークスペースを解析する

```sh
./rattlepack resolve react-native --from "$APP/index.js" --platform ios
./rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
./rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

最後の例はアプリと同じ階層に `packages` ディレクトリがある場合に使います。Hermes と Babel のワーカーが静的な依存関係を並列に抽出し、Rattle がパッケージのエクスポート解決、ディレクトリの索引作成、グラフ探索、循環検出、変更の影響範囲の特定を行います。

ソース解析用のグラフには実行されない分岐が含まれることがあり、変換時に追加される依存関係は反映されません。バンドル生成には変換後のグラフを使います。

## 関連ドキュメント

- [CLI と FileMap](docs/reference.md) · [常駐デーモンと差分更新](graph/daemon.md) · [複数ディレクトリの監視](docs/watch.md)
- [グラフの検証方法](docs/invariants.md) · [差分更新の測定](bench/incremental.md) · [10 万ノードと 20 パッケージの負荷テスト](bench/scale.md)
- [モジュール解決の測定](bench/README.md) · [ソースグラフの測定](bench/graph.md) · [開発とテストの手引き](CONTRIBUTING.md)

このリポジトリは非公開で、ライセンスは未設定です。コンパイラーのバイナリやサンプルアプリ本体は同梱していません。

`npm run test:rn` で一時的な React Native アプリを使った統合テストを実行できます。
