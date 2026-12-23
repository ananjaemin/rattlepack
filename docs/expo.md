# Expo apps

Rattlepack bundles Expo apps, including Expo Router, and serves them to debug
builds with Fast Refresh. It needs Expo SDK 58 or newer. Release builds made by
Xcode, Gradle or `expo run:*` still use Expo's own bundler.

```sh
npx rattlepack start
npx expo run:ios --no-bundler
```

The first command serves the app on port 8081, where a debug build looks for it.
The second builds and starts the app without Expo's own server.

```sh
npx rattlepack bundle --platform ios --out main.jsbundle --assets ios-assets
```

Without an entry, both commands start where Expo does: at `main` in `package.json`,
or at `App` in the app root.

An app is an Expo app when its `package.json` depends on `expo`. A React Native app
that only uses packages from Expo can turn this off with `"expo": false` in
[`rattlepack.json`](config.md#expo).

## What works

Expo's own packages decide most of this, so the result follows the SDK you have
installed.

- `babel-preset-expo` with the options Expo passes to it, or your own Babel
  configuration. `--babel` is not needed. React Compiler follows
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
- CSS is left out, as Expo does for native apps. NativeWind has not been checked.
- `metro.config.js` is not read. Put aliases and extensions in `rattlepack.json`.
- Expo Go, development builds with `expo-dev-client`, EAS Update and Expo Web.
- `start` does not generate the types of typed routes.

## How it is checked

`npm run test:expo` builds the default app of SDK 58 for iOS and Android, in
development and release, with Expo's CLI and with Rattlepack. Both bundles must have
the same modules, and the same image and font files. The exceptions are listed in
[check-expo.cjs](https://github.com/ananjaemin/rattlepack/blob/main/scripts/check-expo.cjs):
each bundler's own runtime, and two icons of Expo Router that exist both as `x.png`
and as `x@1x.png`. We take the first, Expo the second.

The iOS release bundle was also run on a simulator. Android bundles compile with
Hermes, but have not been run in an app.
