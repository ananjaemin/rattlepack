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
