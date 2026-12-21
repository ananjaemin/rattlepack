<p align="center"><img src="docs/banner.svg" alt="Rattlepack" width="100%"></p>
<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <b>한국어</b></p>

# Rattlepack

Apple Silicon Mac에서 실행하는 React Native 빌드 도구입니다. 컴포넌트를 수정하면 실행 중인 앱에 변경된 모듈만 전송합니다. 모노레포에서 패키지 사이의 의존성을 추적하고, 순환 참조와 파일 수정의 영향을 받는 모듈을 찾을 수도 있습니다.

**0.2.1 프리뷰** · macOS 13 이상 arm64 · Node.js 24, React Native 0.89.1, Metro 0.88.2에서 검증

[빠른 시작](#빠른-시작) · [로컬 HMR](#로컬-hmr) · [프로덕션 번들](#프로덕션-번들) · [워크스페이스 분석](#워크스페이스-분석) · [문서](#문서)

## 성능

Apple M1 Max에서 React Native 커뮤니티 템플릿으로 측정한 중앙값입니다. 단위는 밀리초(ms)이며 낮을수록 빠릅니다.

| 작업 | Metro | Rattlepack |
|---|---:|---:|
| App.tsx 개발용 변환 | 5.836 | 0.877 |
| App.tsx 변환 및 압축 | 8.378 | 0.978 |
| iOS HMR 메시지 전달 | 296.789 | 4.516 |
| Android HMR 메시지 전달 | 286.592 | 5.545 |
| iOS 프로덕션 JS | 616.22 | 592.25 |
| Android 프로덕션 JS | 579.49 | 577.30 |
| iOS 프로덕션 JS와 소스맵 | 569.59 | 521.43 |
| Android 프로덕션 JS와 소스맵 | 389.22 | 370.03 |

**첫 로딩**은 이번 HMR 측정에서 Rattlepack이 더 느렸습니다. iOS는 4.53초(Metro 2.11초), Android는 4.46초(Metro 0.92초)였습니다. 캐시 상태를 통일하지 않고 한 번씩 측정한 값입니다.

- **변환**은 한 프로세스에서 파일 하나를 처리하는 시간입니다. 파일 감시, 모듈 경로 탐색, 프로세스 간 통신은 제외했습니다.
- **HMR**은 파일을 쓰기 시작한 순간부터 클라이언트가 WebSocket 메시지를 받아 해석할 때까지 측정했습니다. 기기에서 업데이트를 적용하고 화면을 그리는 시간은 제외했습니다. Metro는 Watchman을, Rattlepack은 자체 파일 감시 기능을 사용했습니다. 여러 작업이 동시에 실행된 Mac에서 이벤트 전달 시간의 편차가 컸습니다.
- **프로덕션**은 캐시가 채워진 상태에서 같은 입력으로 반복 빌드한 결과입니다. 양쪽 모두 Metro 그래프를 사용했습니다. Rattlepack은 앱 파일 두 개를 변환했고, 입력이 동일할 때 검증을 마친 링크 결과와 소스맵을 재사용했습니다.

[측정 방법과 원본 데이터](bench/hot.md)에는 Android 소스맵 빌드에서 Metro가 더 빨랐던 이전 측정도 포함됩니다. 도입 전에는 실제 앱의 첫 빌드와 의존성 변경 시 성능도 확인해 보세요.

## 빠른 시작

```sh
git clone https://github.com/ananjaemin/rattlepack.git
cd rattlepack
npm ci --ignore-scripts
npm run setup
npm run doctor
npm run check
```

[설치 스크립트](scripts/setup.sh)는 커뮤니티 버전의 Rattle 컴파일러와 런타임을 `.darwin/`에 내려받고 두 파일의 SHA-256 값을 확인합니다. 빌드 드라이버는 기본 ARM64 백엔드와 `--unproved` 옵션으로 네이티브 Mach-O 실행 파일을 만듭니다. 이 빌드는 형식 증명을 거치지 않았습니다. 신뢰할 수 있는 프로젝트에서만 사용하세요.

## 로컬 HMR

의존성 설치를 마치고 `index.js`와 Metro 설정을 갖춘 앱을 준비합니다. Rattlepack 저장소 루트에서 `APP`에 앱 경로를 지정합니다.

```sh
APP=/absolute/path/to/mobile
./rattlepack start index.js --root "$APP" --port 8081
```

개발 클라이언트에서 `http://127.0.0.1:8081/index.bundle?platform=ios`를 불러옵니다. Android에서는 포트 포워딩을 설정하고 `platform=android`를 사용합니다. 컴포넌트를 수정하면 서버가 변경된 모듈을 WebSocket으로 보내고 React Refresh가 교체 가능한 컴포넌트를 갱신합니다. 의존성이 바뀌면 앱 전체를 다시 불러올 수 있습니다.

[앱 변환 엔진](docs/hot.md)은 SWC로 JS, JSX, TS, TSX를 처리합니다. 초기 그래프 구성, 외부 패키지와 Flow 변환, 개발용 런타임은 Metro가 담당합니다. 컴포넌트 상태 유지 여부는 React Refresh가 변경을 처리할 수 있는 범위에 달려 있습니다. 개발 빌드에서는 React Hook의 구성을 추적합니다. 로컬 서버는 현재 플랫폼의 번들에 포함된 에셋을 제공하며 디버거 연결은 지원하지 않습니다.

## 프로덕션 번들

```sh
APP=/absolute/path/to/mobile
OUT=$(mktemp -d)
./rattlepack bundle index.js --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map" --assets "$OUT/ios"
./rattlepack bundle index.js --root "$APP" --platform android --engine rattle \
  --out "$OUT/index.android.bundle" --assets "$OUT/android" --watch
```

기본값인 `--engine metro`는 앱의 기존 변환 설정을 따릅니다. `--engine rattle`로 Rattlepack의 앱 변환 엔진을 선택할 수 있습니다. 두 방식 모두 [Rattle 링커](src/link.rt)가 바이트 길이, 진입 모듈, 모듈 참조와 숫자 ID 중복 여부를 검사합니다. 사용자 정의 직렬화기는 지원하지 않습니다.

진입 파일은 `APP`을 기준으로, 출력 경로는 현재 작업 디렉터리를 기준으로 해석합니다. 결과물은 Metro 감시 경로 밖에 저장하세요. `--no-minify`로 압축을 끄고 `--workers`로 작업자 수를 1~16개로 설정할 수 있습니다. 의존성이나 설정을 변경한 경우 서버를 다시 시작하세요.

## 워크스페이스 분석

```sh
./rattlepack resolve react-native --from "$APP/index.js" --platform ios
./rattlepack graph "$APP/index.js" --workers 4 --changed "$APP/App.tsx"
./rattlepack watch "$APP/index.js" --root "$APP" --root "$APP/../packages"
```

마지막 예제는 앱 디렉터리와 같은 상위 경로에 `packages`가 있는 경우입니다. Hermes와 Babel 작업자가 소스에 명시된 의존성을 병렬로 추출합니다. Rattle은 패키지 내보내기 규칙을 적용하고 디렉터리를 색인한 뒤, 그래프를 순회하며 순환 참조와 영향을 받는 모듈을 찾습니다. 소스 그래프에는 실행되지 않는 분기가 포함될 수 있고 변환 과정에서 추가되는 의존성은 빠질 수 있습니다.

## 문서

| 주제 | 가이드 |
|---|---|
| 네이티브 코어 | [Darwin, 리졸버와 FileMap](docs/reference.md) · [그래프 검증](docs/invariants.md) |
| 증분 빌드 | [데몬과 변경분 전송](graph/daemon.md) · [여러 디렉터리 감시](docs/watch.md) |
| 성능 측정 | [리졸버](bench/README.md) · [그래프](bench/graph.md) · [증분 갱신](bench/incremental.md) · [10만 노드 테스트](bench/scale.md) |
| 호환성 | [번들 비교](bench/bundle.md) · [변환과 HMR](docs/hot.md) · [기여 가이드](CONTRIBUTING.md) |

비공개 프리뷰 · `UNLICENSED`. `npm run test:rn`은 임시 React Native 앱에서 통합 테스트를 실행합니다.
