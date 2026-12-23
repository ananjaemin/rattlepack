# Expo apps

Rattlepack bundles Expo apps, including Expo Router, and serves them to debug
builds with Fast Refresh. It needs Expo SDK 58 or newer, and native projects made by
`expo prebuild` or kept in your repository.

## Development

```sh
npx rattlepack start
npx expo run:ios --no-bundler
```

The first command serves the app on port 8081, where a debug build looks for it.
The second builds and starts the app without Expo's own server. This needs no setup.

## Release builds

Xcode and Gradle ask Expo's CLI for the release bundle. Add the config plugin to
`app.json` to have them ask Rattlepack:

```json
{"expo": {"plugins": ["rattlepack"]}}
```

Then run `npx expo prebuild`, with or without `--clean`, and build as usual. The
plugin changes one setting in each native project. If you maintain them yourself,
set these instead:

```sh
# ios/.xcode.env
export CLI_PATH="$PROJECT_DIR/../node_modules/rattlepack/native.cjs"
```

```groovy
// android/app/build.gradle, in the react block
cliFile = file("../../node_modules/rattlepack/native.cjs")
```

A flag that Rattlepack does not support stops the build with an error. Hermes
compilation and source maps stay with React Native's scripts.

`expo run:ios --configuration Release` and `expo run:android --variant release` first
make a bundle with Expo's own bundler. The app does not use it, but it takes time.
Build with Xcode or `./gradlew` to avoid that.

You can also make only the bundle:

```sh
npx rattlepack bundle --platform ios --out main.jsbundle --assets ios-assets
```

Without an entry, `start` and `bundle` start where Expo does: at `main` in `package.json`,
or at `App` in the app root.

An app is an Expo app when its `package.json` depends on `expo`. A React Native app
that only uses packages from Expo can turn this off with `"expo": false` in
[`rattlepack.json`](config.md#expo).

## What works

Expo's own packages decide most of this, so the result follows the SDK you have
installed.

- `babel-preset-expo` with the options Expo passes to it, or your own Babel
  configuration. `--babel` is not needed, and a file only goes through
  [the plugins that change it](babel-cache.md#which-plugins-run). React Compiler follows
  `experiments.reactCompiler` in the app config.
- `EXPO_PUBLIC_*` variables from `.env` files and the shell. Other variables never
  reach the bundle. With `start`, saving an `.env` file rebuilds and reloads the app.
- The routes of Expo Router, and `require.context`. Adding or deleting a route reloads
  the app.
- `paths` and `baseUrl` of `tsconfig.json`, unless `experiments.tsconfigPaths` is off.
- One copy of React, React Native and native modules, even when a package brings its own.

## What does not

- DOM components (`'use dom'`), React Server Components and server functions stop the build.
- `import()` loads from the same bundle. `asyncRoutes` does not split it.
- CSS other than the stylesheet of [NativeWind](nativewind.md) is left out, as Expo does
  for native apps.
- `metro.config.js` is not read. Put aliases and extensions in `rattlepack.json`.
- Expo Go, development builds with `expo-dev-client`, EAS Update and Expo Web.
- Android builds on EAS Build. They run on Linux, and Rattlepack installs only on Macs
  with Apple Silicon.
- `start` does not generate the types of typed routes.

## How it is checked

`npm run test:expo` builds the default app of SDK 58 for iOS and Android, in
development and release, with Expo's CLI and with Rattlepack. Both bundles must have
the same modules, and the same image and font files. The exceptions are listed in
[check-expo.cjs](https://github.com/ananjaemin/rattlepack/blob/main/scripts/check-expo.cjs):
each bundler's own runtime, and two icons of Expo Router that exist both as `x.png`
and as `x@1x.png`. We take the first, Expo the second. React Compiler must have changed
the same components, and with NativeWind added the styles must be the same.

The same app, set up as above, runs on an iOS simulator and an Android emulator for
every pull request. Both check the release build: the first screen, an image, an
`EXPO_PUBLIC_*` value and navigation to a second route. On iOS a debug build is then
edited while it runs, and has to keep its state. Debug builds on Android and phones
have not been checked.
