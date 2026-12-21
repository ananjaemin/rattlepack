# Production bundles on Apple Silicon (0.3.1)

See [full application results](full-app.md) for Rocket.Chat on 0.4.0.

The [RNTester source](https://github.com/facebook/react-native/tree/83347d9dad0e9049beaa0ed77826832534af0bc2/packages/rn-tester)
is the React Native project's own test application. We built both complete
platform entries with their examples and 45 asset families. The standalone
graphs contained 795 modules on iOS and 793 on Android. We copied the
unmodified sources and local test libraries into an installed 0.89.1 community
template so both engines used the same installed RN distribution. This tests
the full JS entries under the template configuration, outside the upstream monorepo.

For [Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e/app/i18n)
we built the actual localization entry with 25 translation files and its RN
dependencies. The complete app entry failed standalone resolution at the
optional fbjs/lib/performanceNow import in react-native-console-time-polyfill.
The numbers below are for that feature only. Metro loads the project's config.
Standalone has its own bootstrap and does not run the project's Babel plugins.
HelloWorld is the community template entry.

## Size in bytes

External asset files are excluded. JS measures the minified UTF-8 output
without a source map. gzip uses Node zlib level 9. HBC is the installed
Hermes compiler's output using -w -emit-binary. We measured gzip and HBC on
the first pair for each platform. The engines generate different module graphs
and runtimes. Smaller JS does not imply faster native startup or a smaller APK.

| Project | Metro JS | RP JS | Metro gzip | RP gzip | Metro HBC | RP HBC |
|---|---:|---:|---:|---:|---:|---:|
| RNTester · iOS | 1,607,545 | 1,538,887 | 377,115 | 387,978 | 2,208,435 | 2,207,765 |
| RNTester · Android | 1,596,492 | 1,533,592 | 376,037 | 388,702 | 2,199,267 | 2,202,858 |
| Rocket.Chat i18n · iOS | 2,919,978 | 2,287,310 | 669,059 | 640,520 | 2,519,154 | 2,416,378 |
| Rocket.Chat i18n · Android | 2,924,195 | 2,291,316 | 670,213 | 641,328 | 2,522,660 | 2,421,132 |
| HelloWorld · iOS | 812,229 | 762,075 | 205,917 | 212,361 | 1,193,533 | 1,187,664 |
| HelloWorld · Android | 815,633 | 766,033 | 206,917 | 213,154 | 1,197,037 | 1,192,529 |

## Time in milliseconds

| Project | Metro empty | RP empty | Metro warm | RP warm |
|---|---:|---:|---:|---:|
| RNTester · iOS | 8926.31 | 1611.10 | 808.74 | 92.04 |
| RNTester · Android | 12686.92 | 2570.80 | 1226.70 | 86.49 |
| Rocket.Chat i18n · iOS | 11177.04 | 1555.41 | 2303.97 | 96.41 |
| Rocket.Chat i18n · Android | 10840.57 | 1328.51 | 2474.37 | 87.07 |
| HelloWorld · iOS | 15374.14 | 3236.91 | 1396.69 | 131.18 |
| HelloWorld · Android | 13353.07 | 1786.24 | 1527.86 | 92.89 |

These are medians from three pairs per platform on a shared Apple M1 Max,
Node 24.22.1, four workers, production mode. Tool order alternates. Each pair
starts with fresh transform and file map caches. Each warm build runs in
another Node process on identical inputs. Watchman is off. The timer includes
process startup, config loading, JS generation, asset metadata, writing JS
and statistics to disk and process exit. It excludes installation, the native
toolchain build, Hermes compilation, gzip, validation and rendering. OS caches
and other workloads were uncontrolled. One Android Metro run for Rocket.Chat
took 32 seconds. The small sample size limits generalization.

## Reproduce

Use a trusted environment with Node 24 on Apple Silicon after setup. The
[fixture script](production.sh) downloads the public sources, disables package
installation scripts and removes the temporary checkout on exit. The template
has floating transitive dependencies. The [runner](production.cjs) checks
warm output equality and asset counts. It runs app registration with mocked
native modules and verifies the Rocket.Chat locale payloads against source JSON.
This does not verify screen rendering or device behavior.

```sh
bash bench/production.sh rntester
bash bench/production.sh rocket
bash bench/production.sh template
```

Raw samples include tool versions and individual timings for
[RNTester](production-rntester.json), [Rocket.Chat localization](production-rocket.json)
and [HelloWorld](production-template.json). The [0.3.0 startup study](startup.md)
used a different timing boundary.
