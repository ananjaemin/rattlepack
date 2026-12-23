# NativeWind

Rattlepack compiles the stylesheet of NativeWind 4 with the app's own Tailwind CSS 3,
as NativeWind does inside Metro. It works in [Expo apps](expo.md) and in React Native apps
built with `--babel`.

Follow [NativeWind's installation](https://www.nativewind.dev/docs/getting-started/installation).
Rattlepack uses three parts of it:

- The Babel configuration, with `nativewind/babel` and `jsxImportSource`.
- `tailwind.config.js`, with `nativewind/preset`.
- The import of the stylesheet, such as `import './global.css'`. A `.css` file is taken as
  NativeWind's when it has `@tailwind`, or an `@import` of `tailwindcss/…`.

It does not read `metro.config.js`, so `withNativeWind` can stay for other tools. If you
pass `inlineRem` to it, set [`inlineRem`](config.md#inlinerem) in `rattlepack.json` too. The
build stops if you forget. Its other options are not read.

NativeWind's Metro configuration also creates `nativewind-env.d.ts`. Without Metro, add
that file yourself, with `/// <reference types="nativewind/types" />`.

With `start`, saving a class, the stylesheet or `tailwind.config.js` updates the app and
keeps its state. A mistake in the CSS shows as an error screen until it is fixed.

NativeWind 5 and Tailwind CSS 4 stop the build with an error. `global.css` without
Tailwind is left out of Expo apps.

`npm run test:expo` builds an app with NativeWind for iOS and Android, with Expo's CLI and
with Rattlepack, and compares every rule, variable and animation.
