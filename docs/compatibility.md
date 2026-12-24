# Library compatibility

`npm run compare -- --libraries` builds one screen per library with Metro and with
Rattlepack, for iOS and Android, in development, release and minified release. A library
is the same when, in all six builds:

- every import in the bundle resolves to the same file
- the screen renders the same on the Hermes version React Native 0.89.1 ships, and makes
  the same calls to native modules and views

The [known differences](metro.md) do not count. Nothing is drawn and no native code runs, so
this says that the JavaScript is right. It does not say how the library behaves on a phone.

The command writes this table.

<!-- npm run compare -- --libraries -->
| Package | Version | Engine | Result | Screen |
|---|---|---|---|---|
| @apollo/client | 4.3.12 | default | Same as Metro | [apollo](../scripts/compare/libraries/apollo.js) |
| @emotion/native | 11.11.0 | default | Same as Metro | [styling](../scripts/compare/libraries/styling.js) |
| @gorhom/bottom-sheet | 5.2.14 | `--babel` | Same as Metro | [bottom-sheet](../scripts/compare/libraries/bottom-sheet.js) |
| @react-native-async-storage/async-storage | 3.2.1 | default | Same as Metro | [storage](../scripts/compare/libraries/storage.js) |
| @react-native-community/netinfo | 12.1.2 | default | Same as Metro | [storage](../scripts/compare/libraries/storage.js) |
| @react-native-vector-icons/ionicons | 14.0.2 | default | Same as Metro | [native-views](../scripts/compare/libraries/native-views.js) |
| @react-navigation/bottom-tabs | 7.24.0 | default | Same as Metro | [navigation](../scripts/compare/libraries/navigation.js) |
| @react-navigation/native | 7.5.5 | default | Same as Metro | [navigation](../scripts/compare/libraries/navigation.js) |
| @react-navigation/native-stack | 7.22.0 | default | Same as Metro | [navigation](../scripts/compare/libraries/navigation.js) |
| @reduxjs/toolkit | 2.17.0 | default | Same as Metro | [redux](../scripts/compare/libraries/redux.js) |
| @sentry/react-native | 8.40.2 | default | Same as Metro | [sentry](../scripts/compare/libraries/sentry.js) |
| @shopify/flash-list | 2.3.3 | default | Same as Metro | [flash-list](../scripts/compare/libraries/flash-list.js) |
| @tanstack/react-query | 5.108.9 | default | Same as Metro | [react-query](../scripts/compare/libraries/react-query.js) |
| axios | 1.23.0 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| date-fns | 4.4.0 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| dayjs | 1.11.23 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| formik | 2.4.9 | default | Same as Metro | [forms](../scripts/compare/libraries/forms.js) |
| i18next | 27.2.16 | default | Same as Metro | [i18n](../scripts/compare/libraries/i18n.js) |
| jotai | 3.1.1 | default | Same as Metro | [stores](../scripts/compare/libraries/stores.js) |
| lodash | 4.18.1 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| lottie-react-native | 7.5.3 | default | Same as Metro | [native-views](../scripts/compare/libraries/native-views.js) |
| mobx | 7.1.8 | default | Same as Metro | [stores](../scripts/compare/libraries/stores.js) |
| mobx-react-lite | 5.1.4 | default | Same as Metro | [stores](../scripts/compare/libraries/stores.js) |
| moment | 2.31.0 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| react-hook-form | 7.94.0 | default | Same as Metro | [forms](../scripts/compare/libraries/forms.js) |
| react-i18next | 18.0.4 | default | Same as Metro | [i18n](../scripts/compare/libraries/i18n.js) |
| react-native-gesture-handler | 3.5.1 | `--babel` | Same as Metro | [bottom-sheet](../scripts/compare/libraries/bottom-sheet.js), [gesture-handler](../scripts/compare/libraries/gesture-handler.js) |
| react-native-keyboard-controller | 1.25.1 | `--babel` | Same as Metro | [keyboard-controller](../scripts/compare/libraries/keyboard-controller.js) |
| react-native-maps | 1.29.11 | default | Same as Metro | [native-views](../scripts/compare/libraries/native-views.js) |
| react-native-paper | 5.15.5 | default | Same as Metro | [paper](../scripts/compare/libraries/paper.js) |
| react-native-reanimated | 4.8.1 | `--babel` | Same as Metro | [reanimated](../scripts/compare/libraries/reanimated.js) |
| react-native-svg | 15.16.2 | default | Same as Metro | [svg](../scripts/compare/libraries/svg.js) |
| react-native-webview | 14.0.1 | default | Same as Metro | [native-views](../scripts/compare/libraries/native-views.js) |
| react-native-worklets | 0.14.3 | `--babel` | Same as Metro | [reanimated](../scripts/compare/libraries/reanimated.js) |
| react-redux | 9.3.2 | default | Same as Metro | [redux](../scripts/compare/libraries/redux.js) |
| rxjs | 7.8.2 | default | Same as Metro | [utilities](../scripts/compare/libraries/utilities.js) |
| styled-components | 6.7.0 | default | Same as Metro | [styling](../scripts/compare/libraries/styling.js) |
| yup | 1.7.1 | default | Same as Metro | [forms](../scripts/compare/libraries/forms.js) |
| zod | 4.6.7 | default | Same as Metro | [forms](../scripts/compare/libraries/forms.js) |
| zustand | 5.1.1 | default | Same as Metro | [stores](../scripts/compare/libraries/stores.js) |

They were installed with @emotion/react 11.14.0, @react-navigation/elements 2.9.49, graphql 16.15.0, react-native-safe-area-context 5.11.1, react-native-screens 4.31.0.
<!-- end -->

Libraries with worklets need the app's Babel configuration, so build them with `--babel`.
The others work with the default engine, which does not read it.

Zod 4 uses `export * as`. React Native's Babel preset does not compile that, so with
Metro or `--babel` the app needs `@babel/plugin-transform-export-namespace-from`. The default
engine needs nothing.

## Rocket.Chat

[Rocket.Chat](https://github.com/RocketChat/Rocket.Chat.ReactNative) is a chat app of about
5,800 modules. We built version 4.80.0 (commit `69a5449`) with Rattlepack and ran it
against a local server, version 8.9.3. Its app code was not changed.

It needs `--worklets` and this `rattlepack.json`:

```json
{
  "expo": false,
  "alias": { "storybook": false, "@storybook": false },
  "sourceExts": ["mock.ts", "js", "jsx", "json", "ts", "tsx", "mjs"],
  "polyfills": ["expo/virtual/streams.js"]
}
```

### Android

The app has 76 end-to-end tests for Android. With its release build on an emulator, 65 of
them have passed, over several runs: some failed until we added the users and rooms they
expect to the server. We only changed the server address in the test helpers. The tests
cover login, deep links, rooms, threads, search, attachments, teams, screen lock and
messages sent and received while offline.

| Tests that did not pass | Reason |
|---|---|
| Encrypted rooms | Read receipts need a paid server license. It stops at the same step with Metro. |
| Custom categories (2) | Needs a paid server license |
| Button kit, polls | Need apps installed on the server |
| CAS login, client certificate | Need a login service or a certificate that we did not set up |
| Jump to a message | Needs a room with exactly the expected messages |
| Connect to a workspace | Uses an AI agent, which we did not run |
| SAML login, share extension | The app's authors skip them on Android |

### iOS

The release build ran on a simulator. Login, the room list, formatted messages that
arrive live, four settings screens and the dark theme work, and the session is kept
after a relaunch.

We also used it by touch: scrolled a room, swiped a room for its buttons, sent a message,
held it for its menu, dragged that menu up and down, added a reaction, swiped back, and
changed the theme from the side menu.

In a debug build, adding a file with its import, editing it and removing it again
updated the settings screen without a reload.

Push notifications were not checked, and neither was a phone.
