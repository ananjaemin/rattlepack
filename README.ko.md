<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>한국어</b></p>

# Rattlepack

Apple Silicon Mac에서 실행하는 React Native 빌드 도구입니다. 컴포넌트를 수정하면 실행 중인 앱에 변경된 모듈만 전송합니다. 모노레포에서 패키지 사이의 의존성을 추적하고, 순환 참조와 파일 수정의 영향을 받는 모듈을 찾을 수도 있습니다.

Metro를 로드하지 않고 iOS·Android 초기 번들을 만들고 로컬 HMR을 제공합니다.

**0.5.0-alpha.1 프리뷰** · macOS 13 이상 arm64 · Node.js 24, React Native 0.88.2 / 0.89.1, Metro 0.87.2 / 0.88.2에서 검증

[빠른 시작](#빠른-시작) · [로컬 HMR](#로컬-hmr) · [프로덕션 번들](#프로덕션-번들) · [워크스페이스 분석](#워크스페이스-분석) · [문서](#문서)

[릴리즈 노트](CHANGELOG.md) · JS 증분 빌드에는 `--map`, `--assets`, `--hbc` 없이 `--watch`를 사용하세요. 로컬 JS·TS import를 소규모로 변경하면 기존 그래프를 재사용해 번들을 다시 연결합니다.

[그래프 및 증분 빌드 증명 범위](docs/invariants.md) · [Rocket.Chat benchmarks](https://github.com/ananjaemin/rattlepack/tree/main/bench/watch)

## 빠른 시작

React Native 앱 루트에서 사용하는 패키지 매니저 하나를 선택하세요. 설치하거나 업데이트한 뒤에는 setup을 한 번 실행하세요. Yarn은 `node-modules` 링커를 사용하세요.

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

[설치 스크립트](scripts/setup.sh)는 커뮤니티 버전의 Rattle 컴파일러와 런타임을 `.darwin/`에 내려받고 두 파일의 SHA-256 값을 확인합니다. 빌드 드라이버는 기본 ARM64 백엔드와 `--unproved` 옵션으로 네이티브 Mach-O 실행 파일을 만듭니다. 이 빌드는 형식 증명을 거치지 않았습니다. 신뢰할 수 있는 프로젝트에서만 사용하세요.

## 로컬 HMR

`index.js`가 있는 앱 루트에서 실행하세요. 아래 예시의 `npx rattlepack`은 `pnpm exec rattlepack`이나 `yarn rattlepack`으로 바꿔도 됩니다.

```sh
APP="$PWD"
npx rattlepack start index.js --root "$APP" --port 8081
```

개발 클라이언트에서 `http://127.0.0.1:8081/index.bundle?platform=ios`를 불러옵니다. Android에서는 포트 포워딩을 설정하고 `platform=android`를 사용합니다. 컴포넌트를 수정하면 서버가 변경된 모듈을 WebSocket으로 보내고 React Refresh가 교체 가능한 컴포넌트를 갱신합니다. 의존성이 바뀌면 앱 전체를 다시 불러올 수 있습니다.

[HMR](docs/hot.md) · `--watch-folder DIR`

## 프로덕션 번들

```sh
APP="$PWD"
OUT=$(mktemp -d)
npx rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --hbc "$OUT/main.hbc" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
npx rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --watch
```

기본값 `--engine rattle`은 네이티브 리졸버와 [링커](src/link.rt), 병렬 SWC 변환기, 자체 런타임을 사용합니다. Metro와 Babel 설정은 읽지 않습니다. 앱의 Metro 0.87.x / 0.88.x 설정이 필요하면 `--engine metro`를 사용하세요. 사용자 정의 직렬화기는 지원하지 않습니다.

`--no-minify` · `--workers 1…16` · `--watch-folder DIR`

## 워크스페이스 분석

```sh
APP="$PWD"
npx rattlepack resolve react-native --from "$APP/index.js" --platform ios
npx rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
npx rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

마지막 예제는 앱 디렉터리와 같은 상위 경로에 `packages`가 있는 경우입니다. Hermes와 Babel 작업자가 소스에 명시된 의존성을 병렬로 추출합니다. Rattle은 패키지 내보내기 규칙을 적용하고 디렉터리를 색인한 뒤, 그래프를 순회하며 순환 참조와 영향을 받는 모듈을 찾습니다. 소스 그래프에는 실행되지 않는 분기가 포함될 수 있고 변환 과정에서 추가되는 의존성은 빠질 수 있습니다.

## Babel 영구 캐시

Rocket.Chat 코드를 바꾸지 않고 프로덕션 번들을 다시 만들 때 중앙값은 iOS에서 Metro 9,816ms, Rattlepack 230ms였고 Android에서는 각각 7,894ms, 218ms였습니다. 각 조건에서 새 프로세스로 세 번 측정했습니다.

[측정 방법](bench/babel-speed.md) · [캐시 제약](docs/babel-cache.md)

## 배포 번들 크기

Rocket.Chat 앱 전체를 `index.js`부터 빌드했습니다. Rattlepack에서는 Metro 로드를 차단하고 각 행에서 동일한 Hermes 옵션을 적용했습니다.

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 10,275,679 | −9.4% |
| iOS · Hermes | 14,572,251 | 14,006,805 | −3.9% |
| iOS · Hermes -g0 | 12,095,680 | 11,747,572 | −2.9% |
| Android · JS | 11,355,861 | 10,294,515 | −9.3% |
| Android · Hermes | 14,604,514 | 14,040,343 | −3.9% |
| Android · Hermes -g0 | 12,122,384 | 11,775,308 | −2.9% |

네이티브 모듈을 모의한 JS 환경에서 앱 등록과 제스처 Worklet 하나를 검증했습니다. 기기 동작은 미검증입니다. 이 앱에는 `--worklets`를 사용하고 Hermes 디버그 정보를 제외하려면 `--hbc-compact`를 추가하세요.

[Rocket.Chat · 0.4.0](bench/full-app.md) · [RNTester · 0.3.1](bench/production.md) · [0.3.0](bench/startup.md)

## 소스에서 개발하기

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

## 문서

| 주제 | 가이드 |
|---|---|
| 네이티브 코어 | [Darwin, 리졸버와 FileMap](docs/reference.md) · [그래프 검증](docs/invariants.md) |
| 증분 빌드 | [데몬과 변경분 전송](graph/daemon.md) · [여러 디렉터리 감시](docs/watch.md) |
| 성능 측정 | [리졸버](bench/README.md) · [그래프](bench/graph.md) · [증분 갱신](bench/incremental.md) · [10만 노드 테스트](bench/scale.md) |
| 호환성 | [번들 비교](bench/bundle.md) · [변환과 HMR](docs/hot.md) · [기여 가이드](CONTRIBUTING.md) |

공개 프리뷰 · [MIT](LICENSE). `npm run test:rn`은 임시 React Native 앱에서 통합 테스트를 실행합니다.
