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
for platform in ios android; do
  ./rattlepack bundle index.js --root "$app" --platform "$platform" \
    --out "$fixture/$platform.js" --map "$fixture/$platform.map" --assets "$fixture/$platform-assets"
  "$app/node_modules/hermes-compiler/hermesc/osx-bin/hermesc" -w -emit-binary \
    -out "$fixture/$platform.hbc" "$fixture/$platform.js"
  test -s "$fixture/$platform.hbc"
  test -n "$(find "$fixture/$platform-assets" -type f -print -quit)"
done
node scripts/check-rn.cjs "$fixture"
