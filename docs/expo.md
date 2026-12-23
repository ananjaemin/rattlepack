# Expo apps

`rattlepack bundle` builds the JavaScript of Expo apps, including Expo Router.
It needs Expo SDK 58 or newer. The dev server and `expo run:*` do not work with
Expo apps yet, so use `expo start` for development.

```sh
npx rattlepack bundle --platform ios --out main.jsbundle --assets ios-assets
```

Without an entry, the build starts where Expo's own does: at `main` in
`package.json`, or at `App` in the app root.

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
  reach the bundle.
- The routes of Expo Router, and `require.context`.
- `paths` and `baseUrl` of `tsconfig.json`, unless `experiments.tsconfigPaths` is off.
- One copy of React, React Native and native modules, even when a package brings its own.

## What does not

- DOM components (`'use dom'`), React Server Components and server functions stop the build.
- `import()` loads from the same bundle. `asyncRoutes` does not split it.
- CSS is left out, as Expo does for native apps. NativeWind has not been checked.
- `metro.config.js` is not read. Put aliases and extensions in `rattlepack.json`.
- Expo Go, EAS Update and Expo Web.

## How it is checked

`npm run test:expo` builds the default app of SDK 58 for iOS and Android, in
development and release, with Expo's CLI and with Rattlepack. Both bundles must have
the same modules, and the same image and font files. The exceptions are listed in
[check-expo.cjs](https://github.com/ananjaemin/rattlepack/blob/main/scripts/check-expo.cjs):
each bundler's own runtime, and two icons of Expo Router that exist both as `x.png`
and as `x@1x.png`. We take the first, Expo the second.

The iOS release bundle was also run on a simulator. Android bundles compile with
Hermes, but have not been run in an app.
