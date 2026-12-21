#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
(
  cd "$fixture"
  archive=$(npm pack --silent @react-native-community/template@0.89.1)
  tar -xzf "$archive"
  cd package/template
  npm install --ignore-scripts --no-audit --no-fund
)
app="$fixture/package/template"
export RATTLEPACK_CACHE_DIR="$fixture/standalone-cache"
guard='--require="'"$PWD"'/scripts/no-metro.cjs"'
for platform in ios android; do
  ./rattlepack bundle index.js --engine metro --root "$app" --platform "$platform" \
    --out "$fixture/$platform.js" --map "$fixture/$platform.map" --assets "$fixture/$platform-assets"
  "$app/node_modules/hermes-compiler/hermesc/osx-bin/hermesc" -w -emit-binary \
    -out "$fixture/$platform.hbc" "$fixture/$platform.js"
  test -s "$fixture/$platform.hbc"
  test -n "$(find "$fixture/$platform-assets" -type f -print -quit)"
done
RATTLEPACK_RN_ROOT="$app" node --test test/hot-runtime.test.cjs
node scripts/check-rn.cjs "$fixture"

# Remove the template's Metro installation before testing the default engine.
# The preload also catches accidental loads from nested or parent directories.
mkdir "$fixture/metro-packages" "$fixture/rn-metro-packages"
mv "$app/node_modules/metro" "$app"/node_modules/metro-* "$fixture/metro-packages/"
mv "$app"/node_modules/@react-native/metro-* "$fixture/rn-metro-packages/"
mv "$app/metro.config.js" "$fixture/"
for platform in ios android; do
  NODE_OPTIONS="$guard" ./rattlepack bundle index.js --root "$app" --platform "$platform" \
    --hbc "$fixture/$platform-compact.hbc" --hbc-compact \
    --assets "$fixture/$platform-native-assets" --out "$fixture/$platform-fast.js" --map "$fixture/maps/$platform fast.map"
  grep -Fq "sourceMappingURL=maps/$platform%20fast.map" "$fixture/$platform-fast.js"
  "$app/node_modules/hermes-compiler/hermesc/osx-bin/hermesc" -w -emit-binary \
    -out "$fixture/$platform-fast.hbc" "$fixture/$platform-fast.js"
  test -s "$fixture/$platform-fast.hbc"
  test -s "$fixture/$platform-compact.hbc"
  test "$(wc -c < "$fixture/$platform-compact.hbc")" -lt "$(wc -c < "$fixture/$platform-fast.hbc")"
  test -n "$(find "$fixture/$platform-native-assets" -type f -print -quit)"
  # Reject regressions in shipped JS size on the same release fixture.
  test "$(wc -c < "$fixture/$platform-fast.js")" -lt "$(wc -c < "$fixture/$platform.js")"
  node scripts/check-registration.cjs "$fixture/$platform-fast.js" "$platform"
done
NODE_OPTIONS="$guard" HOT_SMOKE=1 node bench/hot.cjs "$app"
