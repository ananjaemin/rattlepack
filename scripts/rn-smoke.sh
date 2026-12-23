#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Any version or tag of the community template. "previous" is the minor before latest.
version=${RN_VERSION:-0.89.1}
if [[ $version == previous ]]; then
  version=$(npm view @react-native-community/template@latest version | awk -F. '{print $1 "." $2-1}')
fi
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
(
  cd "$fixture"
  archive=$(npm pack --silent @react-native-community/template@"$version")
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
node -p '"React Native "+require(process.argv[1]).version' "$app/node_modules/react-native/package.json"
RATTLEPACK_RN_ROOT="$app" node --test test/hot-runtime.test.cjs
node scripts/check-rn.cjs "$fixture"
scripts/compare/run.sh --app "$app"

# Build through the React Native CLI with the flags Xcode and Gradle pass, then
# compile and compose the maps as their scripts do. Assets must match Metro's.
ln -s "$PWD" "$app/node_modules/rattlepack"
echo "module.exports = {commands: require('rattlepack/commands.cjs')};" > "$app/react-native.config.js"
for platform in ios android; do
  out="$fixture/cli-$platform"
  mkdir -p "$out/assets"
  flags=(--config-cmd "node cli.js config")
  [[ $platform == ios ]] || flags=(--verbose)
  (
    cd "$app"
    node node_modules/react-native/cli.js bundle --entry-file index.js --platform "$platform" \
      --dev false --minify false --reset-cache --bundle-output "$out/main.js" \
      --assets-dest "$out/assets" --sourcemap-output "$out/main.map" "${flags[@]}"
    node_modules/hermes-compiler/hermesc/osx-bin/hermesc -w -emit-binary -O -output-source-map \
      -out "$out/main.hbc" "$out/main.js"
    node node_modules/react-native/scripts/compose-source-maps.js \
      "$out/main.map" "$out/main.hbc.map" -o "$out/composed.map"
  )
  test -s "$out/composed.map"
  # Our own composition, for --hbc-map, must agree.
  node scripts/check-maps.cjs "$out"
  diff -r "$fixture/$platform-assets" "$out/assets"
  # Codegen must have run on the native components of installed packages.
  grep -Fq 'uiViewClassName: "RNCSafeAreaProvider"' "$out/main.js"
done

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

# Install the same app with pnpm and no hoisting, so that a package can load only
# what it declares. The bundle must contain the same files.
strict="$fixture/strict"
mkdir "$strict"
tar -xzf "$fixture"/react-native-community-template-*.tgz -C "$strict" --strip-components 2 package/template
(
  cd "$strict"
  npx --yes pnpm@10.33.0 install --ignore-scripts --config.hoist=false --reporter=silent
)
for platform in ios android; do
  ./rattlepack bundle index.js --root "$strict" --platform "$platform" \
    --hbc "$fixture/$platform-strict.hbc" --hbc-map "$fixture/$platform-strict.hbc.map" --out "$fixture/$platform-strict.js" --map "$fixture/$platform-strict.map"
  node - "$fixture/maps/$platform fast.map" "$fixture/$platform-strict.map" <<'SCRIPT'
const assert = require('node:assert/strict');
const [expected,actual] = process.argv.slice(2).map(file=>{
  const map = JSON.parse(require('node:fs').readFileSync(file,'utf8'));
  return (map.sections ?? [{map}]).flatMap(section=>section.map.sources)
    .map(name=>name.replace(/^.*node_modules\//,'')).sort();
});
assert(actual.length>100);
assert.deepEqual(actual,expected);
SCRIPT
  grep -Fq 'App.tsx' "$fixture/$platform-strict.hbc.map"
done
