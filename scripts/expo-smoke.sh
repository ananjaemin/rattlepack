#!/bin/bash
# Build the default Expo app with Expo's own CLI and with Rattlepack, and compare.
# Then do the same with NativeWind added. Pass a directory with the installed app to
# skip its download.
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
app="${1:-}"
if [[ -z $app ]]; then
  (
    cd "$fixture"
    tar -xzf "$(npm pack --silent expo-template-default@58.0.41)"
    cd package
    npm install --ignore-scripts --no-audit --no-fund
  )
  app="$fixture/package"
fi
app=$(cd "$app" && pwd -P)
export RATTLEPACK_CACHE_DIR="$fixture/cache" EXPO_NO_TELEMETRY=1 CI=1
hermesc="$app/node_modules/hermes-compiler/hermesc/osx-bin/hermesc"
for platform in ios android; do
  for mode in development production; do
    name="$platform-$mode"
    dev=false
    flags=()
    [[ $mode == production ]] || { dev=true; flags=(--dev); }
    (
      cd "$app"
      node_modules/.bin/expo export:embed --platform "$platform" --dev "$dev" --minify false --bytecode false \
        --entry-file node_modules/expo-router/entry.js --bundle-output "$fixture/$name-expo.js" \
        --sourcemap-output "$fixture/$name-expo.map" --assets-dest "$fixture/$name-expo-assets"
    )
    ./rattlepack bundle --root "$app" --platform "$platform" --no-minify ${flags[@]+"${flags[@]}"} \
      --out "$fixture/$name.js" --map "$fixture/$name.map" --assets "$fixture/$name-assets"
    "$hermesc" -w -emit-binary -out "$fixture/$name.hbc" "$fixture/$name.js"
  done
  ./rattlepack bundle --root "$app" --platform "$platform" --out "$fixture/$platform.js"
  "$hermesc" -w -emit-binary -out "$fixture/$platform.hbc" "$fixture/$platform.js"
done
node scripts/check-expo.cjs "$fixture" "$app"

styled="$fixture/nativewind"
cp -cR "$app" "$styled"
rm -rf "$styled/ios" "$styled/android"
cp -R scripts/nativewind/ "$styled/"
(cd "$styled" && npm install --ignore-scripts --no-audit --no-fund nativewind@4.2.7 tailwindcss@3.4.19)
for platform in ios android; do
  (
    cd "$styled"
    node_modules/.bin/expo export:embed --platform "$platform" --dev false --minify false --bytecode false \
      --entry-file node_modules/expo-router/entry.js --bundle-output "$fixture/$platform-styles-expo.js"
  )
  ./rattlepack bundle --root "$styled" --platform "$platform" --no-minify --out "$fixture/$platform-styles.js"
done
node scripts/check-nativewind.cjs "$fixture"
