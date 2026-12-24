#!/bin/bash
# Run only on a trusted machine. Metro loads JavaScript from the selected project.
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
case "${1:-}" in
  template|rntester)
    (
      cd "$fixture"
      archive=$(npm pack --silent @react-native-community/template@0.89.1)
      tar -xzf "$archive"
      cd package/template
      npm install --ignore-scripts --no-audit --no-fund >&2
    )
    app="$fixture/package/template"
    if [[ "$1" == rntester ]]; then
      git clone --depth 1 --branch v0.89.1 --filter=blob:none --sparse \
        https://github.com/facebook/react-native.git "$fixture/rn" >&2
      git -C "$fixture/rn" sparse-checkout set packages/rn-tester packages/react-native-test-library \
        packages/react-native-popup-menu-android >&2
      test "$(git -C "$fixture/rn" rev-parse HEAD)" = 83347d9dad0e9049beaa0ed77826832534af0bc2
      packages="$fixture/rn/packages"
      cp -R "$packages/rn-tester" "$app/tester"
      mkdir "$app/test-library"
      for lib in apple common; do
        cp -R "$packages/react-native-test-library/$lib" "$app/test-library/$lib"
        ln -s "../test-library/$lib" "$app/node_modules/react-native-test-library-$lib"
      done
      cp -R "$packages/react-native-popup-menu-android" "$app/node_modules/@react-native/popup-menu-android"
    fi
    ;;
  rocket|rocket-full|babel-speed|edit-speed)
    app="$fixture/rocket"
    mkdir "$app"
    sha=69a5449809c7211b8b4aca1c471413484a28454e
    curl -fsSL "https://codeload.github.com/RocketChat/Rocket.Chat.ReactNative/tar.gz/$sha" |
      tar -xz --strip-components=1 -C "$app"
    (cd "$app" && npx --yes pnpm@10.33.4 install --frozen-lockfile --ignore-scripts >&2)
    ;;
  *) echo 'Usage: bash bench/production.sh template|rntester|rocket|rocket-full|babel-speed|edit-speed' >&2; exit 1 ;;
esac
if [[ "$1" == rocket-full || "$1" == babel-speed || "$1" == edit-speed ]]; then
  (cd "$app" && node node_modules/patch-package/index.js --error-on-fail >&2)
  # Without these settings it would build as an Expo app, which Metro does not do.
  cp bench/apps/rocket.json "$app/rattlepack.json"
  if [[ "$1" == edit-speed ]]; then
    if [[ "${IMPORT_EDITS:-}" == packages ]]; then
      for spec in date-fns@4.1.0 ramda@0.30.1; do
        target="$app/node_modules/${spec%@*}"
        mkdir "$target"
        archive=$(npm pack --silent --ignore-scripts --pack-destination "$fixture" "$spec")
        tar -xzf "$fixture/$archive" --strip-components=1 -C "$target"
      done
    fi
    node bench/edit-speed.cjs "$fixture" ios android
  elif [[ "$1" == rocket-full ]]; then
    NODE_ENV=production node bench/full-app.cjs "$app" "$fixture"
  else
    for engine in metro rattle; do
      for platform in ios android; do
        generated="$app/node_modules/react-native-worklets/.worklets"
        mv "$generated" "$fixture/previous-$engine-$platform"
        mkdir "$generated"
        node bench/babel-speed.cjs "$app" "$fixture" "$engine" "$platform" >"$fixture/$engine-$platform.json"
      done
    done
    node bench/babel-report.cjs "$fixture"
  fi
else
  node bench/production.cjs "$app" "$1"
fi
