# Rattlepack roadmap

Updated 2026-12-24. Checked against the code for 0.7.0-alpha.0. Milestones are
ordered and have no dates. Each one ships when its exit check passes.

## Where we are

Builds are fast and the output is measured. The React Native 0.89.1 template runs
on an iOS simulator and an Android emulator through the usual CLI, Xcode and
Gradle commands, and its release build runs on an Android phone.

Expo's default app runs in both places too, and so does Rocket.Chat, a chat app of
5,800 modules. Its release build passes most of its own Android tests on an emulator.
No iPhone has been checked.

Builds after an edit and saves are faster than with Metro in all three apps. The output
is compared with Metro's on Hermes: 40 popular packages, RNTester and small cases.

**1.0 means** a React Native developer on Apple Silicon can install Rattlepack,
run their usual iOS and Android commands, develop all day with it and ship
the release build, without Metro.

## Rules for every milestone

- **Correct before fast.** A build we cannot do correctly fails with an error
  that names the cause. It never produces a different app silently.
- **Compare with something independent.** Clean and incremental builds agreeing
  only shows that Rattlepack agrees with itself. Metro and Hermes are the reference.
- **Keep every mismatch as a regression test.**
- **Say what was checked.** Tested, proved and documented are different claims.

## 0.5.x · Trustworthy baseline

- [x] Fix the watch failures behind the red CI runs: ordinary saves reported as
  renames, and saves lost before the file watch becomes active.
- [x] Get CI green on `main`, including `test:rn`.
- [x] Mirror the pinned Rattle compiler, library and source, and use the mirror
  when the original host is unavailable.
- [ ] Move the npm `latest` tag, which still points to 0.4.0-alpha.0.
- [x] Publish from CI, only from a green commit, with npm provenance.

**Exit:** five consecutive green runs on `main`, and a release published by CI.

## 0.6 · Correct output, on a device

**No silent wrong bundles**

- [x] Honor `false` and package-to-package entries in `react-native` and
  `browser` maps.
- [x] Resolve `import` and `require` of the same package separately when its
  `exports` differ.
- [x] Fail the build for `require.context` and computed `require`. Both used to
  fail only when the app ran.
- [x] Warn when a project has a Babel or Metro configuration that the default
  engine ignores, and when a dependency lies outside the watched folders.

**An independent reference**

- [x] Compare the default engine with Metro on a fixed set of apps: which files
  resolve, and what the code does when run on Hermes.
- [x] Fuzz package maps and `exports` against metro-resolver.
- [x] Fuzz edit sequences, including renames, deletes and `package.json` edits.
- [x] Test pnpm and Yarn `node_modules` layouts.

**A real app**

- [x] Launch the RN 0.89 template from a release bundle on an iOS simulator and
  an Android emulator.
- [x] Launch it on an Android phone. The iPhone is part of 0.7.
- [x] Automate the simulator and emulator check. [One script](scripts/device/run.sh)
  runs the release build, then edits a development build while it runs. CI does
  both on iOS. On Android it covers only the release build, because the hosted
  Mac runners cannot start an emulator and Rattlepack only runs on a Mac.
- [x] Export `start` and `bundle` commands for `react-native.config.js` that
  accept the flags Xcode and Gradle pass.
- [x] Set `CLI_PATH` in Xcode. By default RN 0.89 calls its own bundle script
  there, not the Community CLI. Gradle already calls the CLI.
- [x] Leave Hermes compilation and map composition to React Native's scripts in
  these builds. They already do both.
- [x] Document setup and how to switch back to Metro.
- [x] Explain why unminified Hermes output is about 20% larger than Metro's on
  the template, and close the gap where it costs nothing. Every module had its own
  copy of SWC's helpers and its own table of request names. Release builds now
  share both, minified or not, and the template is 1% smaller than Metro's.

**Exit:** `run-ios`, `run-android` and both release builds work on the template,
an automated simulator and emulator check covers them, and the Metro comparison
has no unexplained difference.

## 0.7 · Daily development

- [x] Run the project's Babel config and Worklets in the dev server. A Reanimated
  4 app keeps its state through edits on an iOS simulator and an Android emulator,
  with and without bundle mode.
- [x] Show build errors in the app with their location.
- [x] Answer `/symbolicate`, so LogBox shows source locations.
- [x] Connect React Native DevTools, and serve the source maps it needs.
- [x] Verify Fast Refresh on a simulator and an emulator: state survives and
  errors recover.
- [x] Verify that a reconnect does not leave stale code.
- [ ] Launch the template's release build on an iPhone. It builds and installs
  with a personal team, but has not been started there.
- [x] Support devices over LAN. Loopback stays the default, and `--lan` opens it.
- [x] Load common settings from one config file: aliases, extra extensions,
  watch folders and polyfills. See [rattlepack.json](docs/config.md).
- [x] Check memory and file handles over a long watch session. Memory in use stays
  level over 1,000 edits and 120 rebuilds, with and without Babel.

**Exit:** a Reanimated app gets through a full working day of edits, with
breakpoints and readable errors, without a fallback to Metro.

## 0.8 · Real apps and Expo

- [x] Run Rocket.Chat on both platforms: login, navigation, messages and settings,
  and its own end-to-end tests on Android. See [what passed](docs/compatibility.md#rocketchat).
- [ ] Check its push notifications, and touch on iOS. Push needs a Firebase and an
  Apple account. The iOS check sends commands to the app instead of tapping.
- [x] Support `require.context`, which Expo Router finds its routes with.
- [x] Support what else Expo projects need in `bundle`: `EXPO_PUBLIC_*` variables,
  Expo's Babel preset and its virtual modules. See [Expo apps](docs/expo.md).
- [x] Support the same in the dev server, with Fast Refresh and changes to `.env`.
- [x] Start with prebuild projects: our server plus `expo run:* --no-bundler`, and a
  config plugin for release builds.
- [x] Add React Compiler and NativeWind fixtures. See [NativeWind](docs/nativewind.md).
- [x] Publish a [compatibility table](docs/compatibility.md) generated from tests.

`expo start` has no supported way to replace Metro. Rollipop patches a private
class and has to pin SDK versions. We decide on that after the prebuild route works.
Expo Go, EAS Update and Expo Web come later.

**Exit:** Rocket.Chat and one Expo Router app pass scripted device flows on
iOS and Android.

## 0.9 · Safe to ship

- [x] Check that a release crash [resolves to the right source line](docs/crash-reports.md),
  with React Native's own tool and with `sentry-cli`.
- [ ] Upload a build to Sentry and check the same crash there. This needs an account.
- [x] Compose maps for our own `--hbc` output, with `--hbc-map`.
- [x] Check that clean and cached builds are byte-identical in another folder,
  language and time zone, and with [the same digests](test/portable.test.cjs) in CI.
- [x] Ship the prebuilt native binary in the npm package. This removes the
  compiler download from `setup`.
- [ ] Drop `setup` from the install steps in the READMEs once a version with the
  binary is on npm.
- [x] Test each new React Native minor and publish [a support window](docs/support.md).
  A weekly workflow covers the previous, the latest and the nightly version.
- [x] Add a [security policy](SECURITY.md).
- [ ] Have three outside projects use it for a release cycle.

**Exit:** those three projects ship with it, with no open wrong-output bugs.

## Alongside the milestones

These run in parallel and do not block a release unless noted.

### Benchmarks

- [x] Add Metro with [react-native-swc](https://github.com/oblador/react-native-swc)
  as a baseline, record peak memory, CPU time and cache size, and repeat the
  Rocket.Chat cold build. See [real apps](bench/apps/README.md).
- [x] Beat Metro + SWC on a cold build of the Expo app, although it leaves out React
  Compiler. Only the first dev bundle with an empty cache is still slower.
- [x] Shorten the first save of a dev session. It was slower than with Metro in Expo and
  Rocket.Chat and is now faster in both.
- [x] Measure HMR up to the frame that shows the edit, on a simulator. It takes 35 ms, and
  177 ms with Metro. See [real apps](bench/apps/README.md#until-the-screen-changes).
- [ ] Repeat that on a physical device.
- [x] Add [Rollipop](https://github.com/rollipop-dev/rollipop), with the template. Re.Pack is already
  included.
- [ ] Come closer to Rollipop on a cold build of the template. It takes 0.68 s and 1.2 s of
  CPU time, and Rattlepack 0.76 s and 2.9 s. About 0.3 s of that is React Native's CLI loading.
- [x] Reproduce each table in the README with one command, `npm run bench`.

react-native-oxc replaces only the resolver and was built against Metro 0.80,
so it is not a useful baseline for current apps.

### Proofs

The proofs cover the graph, incremental patching, search order, batching and reuse
of the last build.
Most are about models. `graph_rules.rt` and `linker.rt` are the parts that also run
in production.

- [x] Run `prove:graph` in CI, including deliberately wrong variants that must
  fail.
- [x] Prove the linker's ID and reference checks. An error there breaks the bundle.
- [x] List every assumption and unproved part [in one document](docs/proofs.md).

The ARM64 binary is linked with `--unproved`. Only the x86-64 Linux backend
carries proofs to machine code. Say so wherever proofs are mentioned.

### Rattle dependency

Upstream Rattle is a research preview that is not maintained or accepting
contributions, and the Apple Silicon compiler is a community prerelease. Keep the
native core small enough to replace.

### Incremental builds

- [x] Resolve again only what an edit can change, also in a new process and with
  `--map` and `--assets`. See [how](docs/reuse-proof.md).
- [x] Patch the bundle in watch mode with `--map` and `--assets`.
- [x] Cache Hermes bytecode for `--hbc`.

More first-import tuning waits until a real app shows a problem.

## Not before 1.0

- Tree shaking and code splitting. Both change what runs, so they need the
  Metro comparison first.
- Module Federation and remote code loading
- A plugin API of our own, Metro custom serializers, framework adapters
- Shared remote cache
- Bundle analyzer, dashboards and an MCP server
- Windows, Intel Macs and Linux ARM64
- Linux x86-64. Reconsider after 0.8, since it would serve Android CI and is
  the only target with a verified backend.
- Splitting the repository into packages

## Status today

From reading the code and its tests on 2026-12-24. *Partial* means that a part or
its test is missing.

| Area | Status | What is missing |
|---|---|---|
| Module resolution | Partial | Custom conditions |
| ESM and CommonJS interop, cycles | Done | |
| Optional dependencies | Done | |
| Assets | Partial | Custom extensions |
| JS source maps | Done | |
| Polyfills and app registration | Partial | Not run on an iPhone |
| Fast Refresh | Partial | Physical devices |
| Incremental JS equals clean build | Done | |
| Transform cache | Partial | Some Babel plugin inputs are not tracked, see [the limits](docs/babel-cache.md) |
| Cache corruption and atomic writes | Done | |
| Metro comparison | Partial | The template, RNTester, small cases and popular libraries, without drawing anything |
| Babel and Worklets | Partial | Run in Expo's default app and Rocket.Chat, the automated tests use stubs |
| React Native CLI, Xcode, Gradle | Partial | Checked with the 0.89.1 template, Expo's default app and Rocket.Chat |
| React Native DevTools | Partial | Checked by hand with 0.89.1 on a simulator and an emulator |
| LAN | Partial | A development build on a physical device |
| Expo | Partial | The default app of SDK 58, on an iOS simulator and, as a release, an Android emulator |
| Proofs | Partial | [Mostly models](docs/proofs.md), and not for the ARM64 binary |
| License, contributing guide | Done | MIT |
| Security policy, provenance, release pipeline | Done | |
