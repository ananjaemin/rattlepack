# Crash reports

A release build made with [React Native's CLI](react-native-cli.md) or [Expo](expo.md) writes the
same source map files as with Metro. With them, a tool that knows Metro's maps finds the source
line of a crash.

## What is checked

[A script](../scripts/device/run.sh) builds a release app, which throws an uncaught error on an
iOS simulator. The app logs the stack, as a crash reporter would see it. Two tools have to find
the function that threw and its caller in the map:

- `metro-symbolicate`, which comes with React Native. The script runs it every time.
- `sentry-cli` 3.8.2, the version that `@sentry/react-native` 8.40.2 installs. It was run by hand.

This was done for the React Native template and for Expo Router. Nothing was uploaded to Sentry,
and Sentry's server was not checked.

## Look up a stack yourself

Hermes puts an address in each frame, such as `address at main.jsbundle:1:104325`. The map covers
it once it is composed with the one from Hermes, which the build scripts do:

```sh
npx metro-symbolicate main.jsbundle.map < stack.txt
```

On iOS, set `SOURCEMAP_FILE` in `ios/.xcode.env` to get the map. Gradle writes it to
`android/app/build/generated/sourcemaps/react/release/index.android.bundle.map`.

Hermes inlines small functions. Their frames are missing, also with Metro.

## Sentry

Upload with Sentry's own [Xcode and Gradle scripts](https://docs.sentry.io/platforms/react-native/sourcemaps/).

Sentry can match a map with a crash in two ways. Its Metro serializer writes a Debug ID into the
bundle and the map. Rattlepack does not run that serializer, so its builds have none. Sentry then
goes by the release and the distribution:

- **Android:** the Gradle script sees that the ID is missing and uploads with both names.
- **iOS:** the Xcode script uses both names, unless `AUTO_RELEASE` is `false` or it gets
  `--no-auto-release`.

If the app sets its own `release` and `dist` in `Sentry.init`, give the build the same values in
`SENTRY_RELEASE` and `SENTRY_DIST`. Otherwise Sentry does not find the map.
