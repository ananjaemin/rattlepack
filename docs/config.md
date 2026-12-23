# rattlepack.json

Put `rattlepack.json` in the app root for settings that `start` and `bundle` share.
Builds from Xcode, Gradle and `react-native start` read it too. Every setting is
optional, and paths start at the app root.

```json
{
  "alias": {"@": "./src", "$env": "./config/production.ts", "old-package": "new-package", "storybook": false},
  "sourceExts": ["js", "jsx", "json", "ts", "tsx", "mjs"],
  "watchFolders": ["../../packages"],
  "polyfills": ["./polyfills/intl.js"]
}
```

A misspelled setting or a wrong value stops the command. Restart `start` and
`bundle --watch` after changing the file. The `graph`, `resolve`, `watch` and `daemon`
commands and `--engine metro` do not read it.

## alias

Replaces the start of an import. `"@": "./src"` turns `@` into `src` and `@/api/user`
into `src/api/user`, but leaves `@scope/package` alone. The longest matching name wins.
The target is a path that starts with `.` or `/`, or a package. A path goes straight to
the file, so the `exports` of a package there do not apply.

Aliases come before `node_modules`, and also apply to imports inside packages. They
work with `import`, `require()`, `import()` and images. Relative imports are never
replaced.

`false` replaces a package and everything below it with an empty module, as in the
`react-native` field of a `package.json`. An app whose Metro configuration has
Storybook's `onDisabledRemoveStorybook` needs `"storybook": false` and
`"@storybook": false`.

An app that only runs its Babel configuration for `babel-plugin-module-resolver` can
move the aliases here and leave out `--babel`. TypeScript and Jest need their own
copy, in `paths` and `moduleNameMapper`.

## sourceExts

The extensions to try for an import without one, in this order. It is Metro's
`resolver.sourceExts` and replaces the default list: `js`, `jsx`, `json`, `ts`, `tsx`.
[Expo apps](expo.md) start with Expo's list: `ts`, `tsx`, `mjs`, `js`, `jsx`, `json`, `cjs`,
`scss`, `sass`, `css`.
Each of them is tried with `.ios` or `.android`, then `.native`, then alone, before the
next one.

An extension can have several parts. With `"e2e.ts"` first, `./api` finds `api.e2e.ts`
before `api.ts`. The last part decides how a file is compiled: `ts` and `tsx` are
TypeScript, `json` is data, and anything else is JavaScript. Images and other assets
cannot be source files, so `svg` is refused.

## watchFolders

Directories outside the app root whose files should update the app when they change,
such as the packages of a monorepo. `--watch-folder` adds more.

## polyfills

Modules that run before the entry, in order. `--polyfill` adds more after them.

## inlineRem

How many pixels a `rem` is in an app with [NativeWind](nativewind.md), or `false` to
decide while the app runs. The default is 14, as in NativeWind. Set it here if you pass
`inlineRem` to `withNativeWind`.

## expo

Whether to build as an [Expo app](expo.md). The default is `true` when `package.json`
depends on `expo`. Set it to `false` for a React Native app that uses packages from
Expo but not its preset, app config or `.env` files.
