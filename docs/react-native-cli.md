# Use Rattlepack with the React Native CLI

`react-native start`, `run-ios`, `run-android` and release builds in Xcode and
Gradle can use Rattlepack instead of Metro. Checked with the React Native 0.89.1
template on an iOS simulator and an Android emulator. The release build was also
launched on an Android phone. No iPhone has been checked.

## Setup

1. Add the commands to `react-native.config.js` in the app root. They replace
   the `start` and `bundle` commands that run Metro.

   ```js
   module.exports = {
     commands: require('rattlepack/commands.cjs'),
   };
   ```

2. Add one line to `ios/.xcode.env`. Without it, Xcode calls React Native's own
   bundle script, which always runs Metro.

   ```sh
   export CLI_PATH="$PROJECT_DIR/../node_modules/react-native/cli.js"
   ```

   Point it at the hoisted `node_modules` in a monorepo. Do not look the path up
   with `require.resolve('react-native/cli')`. The package does not export that
   path, so the lookup fails and Xcode falls back to Metro without an error.

   Some projects changed the "Bundle React Native code and images" build phase so that
   it no longer reads `.xcode.env`. Put the line at the top of that phase instead. The
   build log says `Welcome to Metro` if Metro still makes the bundle.

3. Gradle needs no change unless `android/app/build.gradle` sets `cliFile` or
   `bundleCommand`. Remove those settings if it does.

Run the usual commands afterwards. The first line of `npx react-native start`
says `Rattlepack` when the setup is active.

## What the commands accept

The commands take the flags that Xcode, Gradle, `run-ios` and `run-android`
pass. A Metro flag that Rattlepack does not support, such as `--config`,
`--transformer` or `--https`, stops the command with an error instead of being ignored.

Import aliases, source extensions, watch folders and polyfills belong in
[`rattlepack.json`](config.md), which both commands read in every build.

Both commands also take `--babel`, `--worklets` and `--polyfill MODULE`.
Apps with Reanimated need `--babel`, see [Babel and Worklets](hot.md#babel-and-worklets).
`run-ios` and `run-android` start the server without these flags, so start it
yourself first, for example with `npx react-native start --babel`. For release
builds, add them to `EXTRA_PACKAGER_ARGS` in Xcode and to `extraPackagerArgs` in
the `react` block of `android/app/build.gradle`.

`start` also takes `--lan`, which lets [phones on the same network](hot.md#devices-on-the-network)
connect.

Both commands print a warning when the app has a `babel.config.js` or
`metro.config.js` they do not use. The files from the React Native template cause
no warning. In a monorepo, `start` also names workspace packages it does not
watch. Add their folders to `watchFolders` in `rattlepack.json`.

Hermes compilation and source map composition stay with React Native's own
scripts, so crash reporting tools that hook into them see the usual files. See
[crash reports](crash-reports.md).

## Switch back to Metro

Remove the `commands` line from `react-native.config.js` and the `CLI_PATH` line
from `ios/.xcode.env`.
