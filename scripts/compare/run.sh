#!/bin/bash
# Compares the default engine with Metro: which files resolve, and what the code
# does on Hermes. Also compares what the compiler reads without a parser with one. Pass --rntester to add React Native's own test app, which takes
# about ten minutes, and --app to start from an installed template. --libraries
# compares screens of popular packages instead, all or the named ones. All of them
# also update docs/compatibility.md.
set -euo pipefail
cd "$(dirname "$0")/../.."
app= rntester= libraries= out=
while (($#)); do
  case $1 in
    --app) app=$(cd "$2" && pwd); shift ;;
    --out) mkdir -p "$2"; out=$(cd "$2" && pwd); shift ;;
    --rntester) rntester=1 ;;
    --libraries)
      libraries=all
      if [[ ${2-} && $2 != --* ]]; then libraries=$2; shift; fi ;;
    *) echo "Usage: scripts/compare/run.sh [--app DIR] [--out DIR] [--rntester] [--libraries [NAME,...]]" >&2; exit 1 ;;
  esac
  shift
done
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if [[ $app ]]; then
  cp -cR "$app" "$work/app"
else
  archive=$(cd "$work" && npm pack --silent @react-native-community/template@0.89.1)
  tar -xzf "$work/$archive" -C "$work"
  mv "$work/package/template" "$work/app"
  (cd "$work/app" && npm install --ignore-scripts --no-audit --no-fund)
fi
app="$work/app"

# React Native publishes the Hermes it ships for macOS too.
hermes=$(node -p "require('$app/node_modules/hermes-compiler/package.json').version")
case $hermes in
  260318099.0.5) checksum=4e137490ffdf5b145bd629c5cabdfe9aee54573308d7c357bc3300ac78d64507 ;;
  260318099.0.9) checksum=41d2afb0a90a6c2acdf70951323ff95251bfdbfdee2165b5bd907dad2e9b2219 ;;
  *) echo "React Native ships Hermes $hermes now. Add its checksum to $0" >&2; exit 1 ;;
esac
curl -fsSL --retry 3 -o "$work/hermes.tgz" \
  "https://repo1.maven.org/maven2/com/facebook/hermes/hermes-ios/$hermes/hermes-ios-$hermes-hermes-ios-release.tar.gz"
echo "$checksum  $work/hermes.tgz" | shasum -a 256 -c - >/dev/null
tar -xzf "$work/hermes.tgz" -C "$work" ./destroot/include ./destroot/Library/Frameworks/macosx/hermesvm.framework
frameworks="$work/destroot/Library/Frameworks/macosx"
jsi="$app/node_modules/react-native/ReactCommon/jsi"
xcrun --sdk macosx clang++ -std=c++20 -O1 -I"$jsi" -I"$work/destroot/include" scripts/compare/host.cpp \
  "$jsi/jsi/jsi.cpp" -F"$frameworks" -framework hermesvm -Wl,-rpath,"$frameworks" -o "$work/host"

cp -R scripts/compare/language "$app/language"
if [[ $libraries ]]; then
  cp -R scripts/compare/libraries "$app/libraries"
  # shellcheck disable=SC2046
  (cd "$app" && npm install --ignore-scripts --no-audit --no-fund --save-exact \
    $(node -p 'Object.entries(require("./libraries/versions.json")).map(item=>item.join("@")).join(" ")'))
fi
if [[ $rntester ]]; then
  git clone -q --depth 1 --branch v0.89.1 --filter=blob:none --sparse \
    https://github.com/facebook/react-native.git "$work/rn"
  packages="$work/rn/packages"
  git -C "$work/rn" sparse-checkout set packages/rn-tester packages/react-native-test-library \
    packages/react-native-popup-menu-android
  cp -R "$packages/rn-tester" "$app/tester"
  rm -f "$app/tester/metro.config.js" "$app/tester/babel.config.js"
  cp scripts/compare/tester.js "$app/tester/compare.js"
  # Its files import each other across the packages.
  cp -R "$packages/react-native-test-library" "$app/node_modules/react-native-test-library"
  for part in common apple android; do
    ln -s "react-native-test-library/$part" "$app/node_modules/react-native-test-library-$part"
  done
  cp -R "$packages/react-native-popup-menu-android" "$app/node_modules/@react-native/popup-menu-android"
fi
node scripts/compare/text.cjs "$app"
RATTLEPACK_CACHE_DIR="$work/cache" node scripts/compare/run.cjs "$app" "$work/host" "${out:-$work/out}" ${libraries:+"$libraries"}
