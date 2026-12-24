<p align="center"><img src="docs/banner.webp" alt="Rattlepack" width="100%"></p>

<p align="center"><b>Metro 없이 React Native 번들을 만들고 HMR까지 제공하는 Apple Silicon용 빌드 도구</b></p>

<p align="center">
  <a href="https://www.npmjs.com/package/rattlepack"><img src="https://img.shields.io/npm/v/rattlepack/alpha?style=flat-square&labelColor=0c1222&color=1a9c7b&label=npm" alt="npm 0.8.0-alpha.0"></a>
  <a href="#현재-상태와-제약"><img src="https://img.shields.io/badge/macOS_13%2B-arm64-1a9c7b?style=flat-square&labelColor=0c1222" alt="macOS 13+ arm64"></a>
  <a href="#현재-상태와-제약"><img src="https://img.shields.io/badge/React_Native-0.88_%7C_0.89-1a9c7b?style=flat-square&labelColor=0c1222" alt="React Native 0.88 and 0.89"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a9c7b?style=flat-square&labelColor=0c1222" alt="MIT license"></a>
</p>

<p align="center"><a href="#빠른-시작">빠른 시작</a> · <a href="#벤치마크">벤치마크</a> · <a href="#사용법">사용법</a> · <a href="#현재-상태와-제약">현재 상태와 제약</a> · <a href="#문서">문서</a></p>

<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>한국어</b></p>

Rattlepack은 iOS·Android 번들을 만들고, 로컬 HMR을 제공하고, 모노레포의 의존성 그래프를 분석합니다. 모듈 리졸버와 그래프 코어, 링커는 Rattle로 작성한 네이티브 코드이고, 앱 코드는 SWC가 병렬로 변환합니다.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/apps.svg" alt="iOS 앱 3개에서 측정한 Rattlepack, Metro, Metro + SWC의 중앙값. 수정 후 릴리스 빌드는 React Native 템플릿에서 Rattlepack 357ms, Metro 1,052ms, Expo에서 736ms와 1,937ms, Rocket.Chat에서 1,168ms와 3,739ms. 개발 서버 시작과 HMR 업데이트도 Metro보다 빠름." width="100%"></a></p>

- **빠른 재빌드.** watch 모드에서는 바뀐 파일만 변환해 번들을 다시 연결합니다. import를 추가하거나 지울 때도 마찬가지입니다.
- **로컬 HMR.** 개발 서버가 바뀐 모듈을 WebSocket으로 보내면 React Refresh가 교체 가능한 컴포넌트를 갱신합니다.
- **프로덕션 빌드.** 압축한 JS와 소스맵, 에셋, Hermes 바이트코드를 명령 하나로 만듭니다.
- **필요할 때 쓰는 Babel.** 빌드와 개발 서버에서 프로젝트의 Babel 플러그인과 Reanimated, Worklets를 실행하고, 결과를 캐시해 다음 빌드에서 재사용합니다.
- **워크스페이스 분석.** 패키지 사이의 import를 추적하고, 순환 참조와 변경의 영향을 받는 모듈을 찾습니다.
- **증명된 그래프 규칙.** [그래프와 재연결의 일부 성질](docs/invariants.md)을 Rattle로 증명했습니다. 컴파일된 바이너리는 증명 범위에 들어가지 않습니다.

## 빠른 시작

macOS 13 이상을 실행하는 Apple Silicon Mac이 필요합니다. React Native 앱 루트에서 설치하세요. 네이티브 바이너리가 패키지에 들어 있어 따로 컴파일할 필요가 없습니다.

```sh
npm install -D rattlepack@alpha
npx rattlepack doctor
```

<details>
<summary>pnpm 또는 Yarn 사용하기</summary>

**pnpm**

```sh
pnpm add -D rattlepack@alpha
pnpm exec rattlepack doctor
```

**Yarn** (`node-modules` 또는 `pnpm` 링커 필요)

```sh
yarn add -D rattlepack@alpha
yarn rattlepack doctor
```

</details>

이제 `index.js`가 있는 디렉터리에서 개발 서버를 시작합니다.

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

개발 클라이언트에서 `http://127.0.0.1:8081/index.bundle?platform=ios`를 불러온 뒤 컴포넌트를 수정해 보세요. Android에서는 `platform=android`를 사용합니다. 에뮬레이터는 `10.0.2.2:8081`로 서버에 접속하고, USB로 연결한 기기에서는 `adb reverse tcp:8081 tcp:8081`이 필요합니다. 같은 Wi-Fi에 있는 휴대폰에서 접속하려면 [`--lan`](docs/hot.md#devices-on-the-network)을 추가하세요. 의존성이 바뀌면 앱 전체를 다시 불러올 수 있습니다. 자세한 내용은 [HMR 동작 방식](docs/hot.md)을 참고하세요.

## 벤치마크

### 실제 앱

React Native 템플릿, Expo 기본 앱, 모듈 5,921개인 [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative)의 iOS 릴리스 빌드와 개발 서버를 측정했습니다. Metro + SWC는 [react-native-swc](https://github.com/oblador/react-native-swc)를 적용한 Metro로, Babel만 바꿨을 때의 효과를 보여 줍니다.

0.8.0-alpha.0을 다른 작업도 실행 중인 M1 Max에서 5회 측정한 중앙값입니다. 릴리스에는 소스맵과 에셋이 포함되고 Hermes는 빠집니다. 개발 서버는 첫 번들을 받을 때까지, HMR은 클라이언트가 업데이트를 받을 때까지입니다.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/apps"><img src="docs/first-build.svg" alt="캐시가 없는 첫 릴리스 빌드. 템플릿은 Rattlepack 0.9초, Metro 3.9초, Metro + SWC 1.8초. Expo는 각각 2.6초, 8.5초, 3.4초. Rocket.Chat은 Rattlepack 11.7초, Metro 19.1초." width="100%"></a></p>

- **파일마다 실제로 코드를 바꾸는 Babel 플러그인만 실행합니다.** 나머지는 SWC가 처리합니다. 그래서 첫 빌드 시간이 Expo는 Metro의 3분의 1, Rocket.Chat은 60% 정도입니다.
- **캐시가 없을 때 Expo의 첫 개발 번들은 Metro + SWC가 더 빠릅니다**(2.0초, Rattlepack 2.5초). 다만 앱이 켜 둔 React Compiler를 실행하지 않습니다. Rocket.Chat은 빌드하지 못합니다.
- **템플릿의 첫 빌드는 [Rollipop](https://github.com/rollipop-dev/rollipop)이 더 빠르고**(0.69초, Rattlepack 0.90초) CPU와 메모리도 가장 적게 씁니다. Rollipop은 템플릿에서만 측정했습니다.


<details>
<summary>전체 시간</summary>

| 앱과 작업 | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| 템플릿 · 릴리스, 캐시 없음 | 897 ms | 3,911 ms | 1,842 ms | **694 ms** |
| 템플릿 · 수정 후 릴리스 | **357 ms** | 1,052 ms | 1,010 ms | 681 ms |
| 템플릿 · 개발 서버 시작, 캐시 있음 | **353 ms** | 1,082 ms | 1,139 ms | 1,109 ms |
| 템플릿 · 저장 후 HMR 업데이트 | **3.9 ms** | 122 ms | 106 ms | 73 ms |
| Expo · 릴리스, 캐시 없음 | **2,641 ms** | 8,528 ms | 3,388 ms | – |
| Expo · 수정 후 릴리스 | **736 ms** | 1,937 ms | 1,889 ms | – |
| Expo · 개발 서버 시작, 캐시 있음 | **381 ms** | 1,329 ms | 1,140 ms | – |
| Expo · 저장 후 HMR 업데이트 | **18.5 ms** | 108 ms | 91.5 ms | – |
| Rocket.Chat · 릴리스, 캐시 없음 | **11,724 ms** | 19,126 ms | – | – |
| Rocket.Chat · 수정 후 릴리스 | **1,168 ms** | 3,739 ms | – | – |
| Rocket.Chat · 개발 서버 시작, 캐시 있음 | **673 ms** | 3,821 ms | – | – |
| Rocket.Chat · 저장 후 HMR 업데이트 | **104 ms** | 217 ms | – | – |

</details>

[전체 결과, 메모리, 측정 방법](https://github.com/ananjaemin/rattlepack/tree/main/bench/apps) · 이전 측정: [재빌드](bench/babel-speed.md), [watch 모드](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

### 최소 앱의 watch 재빌드

파일을 저장한 순간부터 압축된 iOS 번들이 디스크에 기록될 때까지의 시간입니다. 파일 감지 시간도 포함하며, 각 값은 10회 측정의 중앙값입니다.

<p align="center"><a href="https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare"><img src="docs/benchmark.svg" alt="파일 저장부터 번들 재생성까지 걸린 시간의 중앙값. 앱 진입 파일 수정은 Rattlepack 4.9ms, Metro 427ms, Re.Pack 3,399ms. lodash-es 첫 import는 각각 78ms, 2,766ms, 4,702ms." width="100%"></a></p>

| 저장한 변경 | Rattlepack | Metro 0.87.2 | Re.Pack 5.5.1 | Metro 대비 |
|---|---:|---:|---:|---:|
| 앱 진입 파일 수정 | **4.9 ms** | 427 ms | 3,399 ms | 87× |
| lodash-es 첫 import | **78 ms** | 2,766 ms | 4,702 ms | 35× |
| 해당 import 제거 | **5.3 ms** | 399 ms | 3,688 ms | 75× |
| 다시 추가 | **51 ms** | 492 ms | 4,501 ms | 9.7× |

M1 Max, React Native 0.88.2, Node 24.22.1에서 측정했습니다. Rattlepack과 Metro는 워커 3개, Re.Pack은 기본 설정을 사용했습니다. 최초 빌드, HMR, Hermes, 기기 새로고침은 제외했습니다. Metro는 실행마다 편차가 컸습니다. [전체 측정값과 재현 방법](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch/compare)

### 번들 크기

Rocket.Chat 전체 JS 번들은 Metro보다 약 12% 작습니다. Hermes로 컴파일한 뒤에는 5%, 디버그 정보를 뺀 `-g0`에서는 3% 작습니다.

<details>
<summary>플랫폼별 크기(바이트)</summary>

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 9,930,002 | −12.4% |
| iOS · Hermes | 14,572,251 | 13,830,292 | −5.1% |
| iOS · Hermes -g0 | 12,095,680 | 11,692,260 | −3.3% |
| Android · JS | 11,355,861 | 9,945,760 | −12.4% |
| Android · Hermes | 14,604,514 | 13,884,048 | −4.9% |
| Android · Hermes -g0 | 12,122,384 | 11,741,636 | −3.1% |

각 행에서 두 도구에 같은 Hermes 옵션을 적용했습니다. 네이티브 모듈을 모의한 JS VM에서 앱 등록과 제스처 Worklet 하나를 확인했으며, 실제 기기에서는 실행하지 않았습니다.

</details>

[Rocket.Chat](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## 사용법

다른 패키지 매니저를 쓴다면 `npx rattlepack`을 `pnpm exec rattlepack`이나 `yarn rattlepack`으로 바꾸세요.

### React Native CLI와 함께 쓰기

앱에 명령을 등록하면 `react-native start`, `run-ios`, `run-android`와 네이티브 릴리스 빌드가 Metro 대신 Rattlepack을 사용합니다.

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

Gradle은 기본 설정이라면 바꿀 것이 없습니다. [자세한 설정과 Metro로 되돌리는 방법](docs/react-native-cli.md)을 참고하세요.

### 프로덕션 번들 만들기

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

| 옵션 | 동작 |
|---|---|
| `--watch` | 저장할 때마다 다시 빌드합니다. `--map`이나 `--assets`를 써도 수정한 모듈만 컴파일합니다. |
| `--engine metro` | 앱에 설치된 Metro 0.87.x / 0.88.x와 그 설정을 사용합니다. 기본 엔진은 Metro 설정을 읽지 않습니다. |
| `--babel` | 프로젝트의 Babel 설정을 실행합니다. 기본값에서는 읽지 않습니다. |
| `--worklets` | Worklets를 번들 모드로 빌드합니다. Babel도 함께 켜집니다. |
| `--hbc-map FILE` | 바이트코드용 소스맵을 만듭니다. `--hbc FILE`, `--map FILE`과 함께 사용합니다. |
| `--hbc-compact` | Hermes 디버그 정보를 제외합니다. `--hbc FILE`과 함께 사용합니다. |
| `--watch-folder DIR` | 앱 루트 밖의 디렉터리를 감시합니다. |
| `--workers 1…16` | 변환 워커 수를 정합니다. |
| `--no-minify` | JS를 압축하지 않습니다. |

import 별칭, 소스 확장자, 감시할 디렉터리, 폴리필은 [`rattlepack.json`](docs/config.md)에 설정합니다.

### 워크스페이스 분석하기

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

마지막 명령은 앱과 같은 위치에 `packages` 디렉터리가 있다고 가정합니다. 소스 코드에서 그래프를 만들기 때문에 실행되지 않는 분기가 포함되거나, 변환 과정에서 추가되는 의존성이 빠질 수 있습니다.

## 현재 상태와 제약

0.8.0-alpha.0은 공개 프리뷰입니다. Node.js 24, React Native 0.88.2 / 0.89.1, Metro 0.87.2 / 0.88.2에서 검증했습니다.

- React Native 0.89.1 템플릿의 릴리스 화면과 HMR 갱신 뒤의 컴포넌트 상태 유지를 iOS 시뮬레이터와 Android 에뮬레이터에서 확인했습니다. 릴리스 빌드는 Android 휴대폰에서도 실행해 봤습니다. iPhone에서는 아직 확인하지 않았습니다.
- 모듈 5,800개 규모의 앱인 [Rocket.Chat](docs/compatibility.md#rocketchat)은 에뮬레이터에서 Android 테스트 76개 중 65개를 통과합니다. 나머지가 실패한 이유는 가이드에 정리했습니다. 푸시 알림과 iOS의 터치 동작은 확인하지 않았습니다.
- 개발 서버는 [`--babel`을 지정해야](docs/hot.md#babel-and-worklets) 프로젝트의 Babel 설정을 실행합니다.
- [Expo 앱](docs/expo.md)은 디버그 빌드와 릴리스 빌드에서 동작합니다. Expo Go, `expo-dev-client`, EAS Update는 지원하지 않습니다.
- 사용자 정의 Metro 직렬화기는 지원하지 않습니다.
- npm 패키지의 네이티브 바이너리는 커뮤니티 버전의 Rattle 컴파일러로 `--unproved` 옵션을 써서 빌드하므로 형식적으로 보증되지 않습니다. `rattlepack setup --from-source`를 실행하면 [이 컴파일러를 내려받아](scripts/setup.sh) SHA-256 값을 확인하고 Mac에서 직접 빌드합니다.
- 빌드와 HMR 과정에서 프로젝트 코드가 실행되므로 신뢰할 수 있는 프로젝트에서만 사용하세요.

## 문서

| 주제 | 가이드 |
|---|---|
| 네이티브 코어 | [CLI, 리졸버, FileMap](docs/reference.md) · [그래프 불변식과 증명](docs/invariants.md) |
| 증분 빌드 | [데몬과 변경분 전송](graph/daemon.md) · [여러 디렉터리 감시](docs/watch.md) · [Babel 캐시](docs/babel-cache.md) |
| 추가 벤치마크 | [리졸버](bench/README.md) · [그래프](bench/graph.md) · [증분 갱신](bench/incremental.md) · [10만 노드 테스트](bench/scale.md) |
| 설정 | [React Native CLI](docs/react-native-cli.md) · [Expo](docs/expo.md) · [NativeWind](docs/nativewind.md) · [크래시 리포트](docs/crash-reports.md) · [rattlepack.json](docs/config.md) |
| 호환성 | [지원 버전](docs/support.md) · [변환과 HMR](docs/hot.md) · [Metro와의 차이](docs/metro.md) · [라이브러리](docs/compatibility.md) · [번들 비교](bench/bundle.md) |
| 프로젝트 | [릴리즈 노트](CHANGELOG.md) · [기여 가이드](CONTRIBUTING.md) |

## 소스에서 개발하기

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

`npm run test:rn`은 임시 React Native 앱에서 통합 테스트를 실행합니다.

## 라이선스

[MIT](LICENSE)
