# Differences from Metro

`npm run compare` builds the same code with Metro 0.88 and with the default
engine, for iOS and Android, in development, release and minified release. It
compares two things:

- which file each import resolves to, for every module in the bundle
- what the bundle does on the Hermes version React Native 0.89.1 ships, with
  native modules replaced by a recorder

It runs the React Native template and [small cases](../scripts/compare/language)
for modules, classes, TypeScript, Flow and JSX. CI runs both. `npm run compare --
--rntester` adds every example of React Native's own test app. Any difference
that is not listed in [run.cjs](../scripts/compare/run.cjs) fails the run.

Native views, layout and timing are not covered, because nothing is drawn.

## Can change what an app does

- Imports run when their module does. Metro can delay them until first use
  (`inlineRequires`, on in the template's release builds). The comparison turns
  that off.
- Flow enums work. React Native's Babel preset removes them, and using one
  throws, unless the app adds `babel-plugin-transform-flow-enums`.
- `process.env.NODE_ENV` is replaced even where `process` is a local variable.
- A function declared in a block stays in the block. Babel makes it visible in the
  whole function, in development only.
- With React Native 0.88, Babel evaluates the computed keys of a destructuring that has
  a rest property before the defaults. Here they run in the order of the code.
- In minified builds, a constant that is read before its line ran can already have
  its value. Functions and classes have other names, as with any minifier.
- The module that `require.resolveWeak` names is in the bundle, but does not run.
  Metro leaves it out unless something else requires it.
- A failed hot update reloads the app. Metro shows the error and keeps running.

## Cannot

- Modules of Metro itself (its hot update client and `import()` loader) and
  helpers from Babel are not in the bundle. SWC brings helpers of its own.
- Polyfills are part of the module graph.
- Development JSX calls `jsx` in packages, not `jsxDEV`, so React names no source
  line for those elements.
- An import of `react`, `codegenNativeComponent` or `codegenNativeCommands` that
  nothing uses after JSX and Codegen have run is dropped.
- An unminified release build keeps a module that is only required behind a constant
  such as `const isIOS = Platform.OS==='ios'`. It never runs. Minifying removes it.
- Warnings about import cycles and deep imports from `react-native` are not printed.
