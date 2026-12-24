#!/bin/bash
# Runs the React Native template on a simulator or emulator with Rattlepack:
# a release build, then a development build that is edited while it runs.
#
#   run.sh ios              creates a simulator and deletes it afterwards
#   run.sh ios-hmr [JSON]   only times edits until a frame shows them, also with Metro
#   run.sh android          uses the device in ANDROID_SERIAL, or the only one
#   run.sh android-build APK [ABI]   only builds the release, for x86_64 or ABI
#   run.sh android-release APK    only runs it, on any system with adb
#
# With CHECK_APP=expo it runs Expo's default template instead.
set -euo pipefail
cd "$(dirname "$0")/../.."
repo=$PWD
kind=${CHECK_APP:-react-native}
target=${1-} apk=${2-} abi=${3-x86_64}
port=8081
case $target in
  ios|android) ;;
  ios-hmr) times=$(cd "$(dirname "${2:-.}")" && pwd)/$(basename "${2:-hmr.json}") target=ios ;;
  android-build|android-release)
    [[ $apk ]] || { echo "Usage: $0 $target APK" >&2; exit 1; }
    apk=$(cd "$(dirname "$apk")" && pwd)/$(basename "$apk") ;;
  *) echo "Usage: $0 ios | ios-hmr [JSON] | android | android-build APK [ABI] | android-release APK" >&2; exit 1 ;;
esac
# Without symlinks, or Xcode sees two projects and makes two build folders.
work=$(cd "$(mktemp -d)" && pwd -P)
out=
if [[ ${CHECK_OUT-} ]]; then mkdir -p "$CHECK_OUT"; out=$(cd "$CHECK_OUT" && pwd); fi
app="$work/package/template"
log="$work/device.log"
times=${times-}
udid= server= stream= built=()
if [[ $kind == expo ]]; then id=com.rattlepack.check
elif [[ $target == ios ]]; then id=org.reactjs.native.example.HelloWorld; else id=com.helloworld; fi

cleanup() {
  status=$?
  # Keep what the screen showed, next to the log.
  if [[ $out && -f $log ]]; then
    cp "$log" "$out/$target.log"
    screenshot "$out/$target.png" || true
  fi
  [[ ! $stream ]] || kill "$stream" 2>/dev/null || true
  if [[ $server ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
  fi
  [[ ! $udid ]] || xcrun simctl delete "$udid" || true
  [[ $target != android && $target != android-release ]] || adb uninstall "$id" >/dev/null 2>&1 || true
  for folder in ${built[@]+"${built[@]}"}; do rm -rf "$folder"; done
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

screenshot() {
  if [[ $udid ]]; then xcrun simctl io "$udid" screenshot "$1" >/dev/null 2>&1
  else adb exec-out screencap -p > "$1"; fi
}

link() {
  npm install --ignore-scripts --no-audit --no-fund
  ln -s "$repo" node_modules/rattlepack
  export RATTLEPACK_CACHE_DIR="$work/cache"
}

template() {
  if [[ $kind == expo ]]; then expo_template; return; fi
  archive=$(cd "$work" && npm pack --silent @react-native-community/template@0.89.1)
  tar -xzf "$work/$archive" -C "$work"
  cp scripts/device/{index,Label,crash}.js "$app/"
  # A pixel, as an asset with one file per scale.
  for scale in '' @2x @3x; do
    printf %s iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII= |
      base64 --decode > "$app/dot$scale.png"
  done
  # The setup from docs/react-native-cli.md.
  echo "module.exports = {commands: require('rattlepack/commands.cjs')};" > "$app/react-native.config.js"
  cp "$app/ios/_xcode.env" "$app/ios/.xcode.env"
  # shellcheck disable=SC2016
  echo 'export CLI_PATH="$PROJECT_DIR/../node_modules/react-native/cli.js"' >> "$app/ios/.xcode.env"
  cd "$app"
  link
}

expo_template() {
  archive=$(cd "$work" && npm pack --silent expo-template-default@58.0.41)
  app="$work/package"
  tar -xzf "$work/$archive" -C "$work"
  cp scripts/device/{Label,crash}.js "$app/"
  # Our routes show the template's screens.
  mv "$app/src/app/index.tsx" "$app/src/components/home.tsx"
  mv "$app/src/app/explore.tsx" "$app/src/components/explore.tsx"
  cp scripts/device/expo/*.js "$app/src/app/"
  echo EXPO_PUBLIC_CHECK=env > "$app/.env"
  cd "$app"
  # The setup from docs/expo.md.
  node -e '
    const fs = require("node:fs");
    const {expo} = JSON.parse(fs.readFileSync("app.json","utf8"));
    Object.assign(expo,{name:"check",slug:"check"});
    expo.ios = {...expo.ios,bundleIdentifier:process.argv[1]};
    expo.android = {...expo.android,package:process.argv[1]};
    expo.plugins.push("rattlepack");
    fs.writeFileSync("app.json",JSON.stringify({expo}));' "$id"
  link
  export EXPO_NO_TELEMETRY=1
  CI=1 node_modules/.bin/expo prebuild --no-install --platform "${target%%-*}"
}

cli() { node node_modules/react-native/cli.js "$@"; }

# Start the app with an empty log. The CLI has started it already, and what that
# one logs must not be taken for this one.
launch() {
  if [[ $stream ]]; then
    kill "$stream" 2>/dev/null || true
    wait "$stream" 2>/dev/null || true
  fi
  if [[ $udid ]]; then
    xcrun simctl terminate "$udid" "$id" 2>/dev/null || true
    : > "$log"
    xcrun simctl spawn "$udid" log stream --level debug --style compact \
      --predicate 'subsystem == "com.facebook.react.log"' >> "$log" 2>&1 &
    stream=$!
    # An app that starts before the stream does logs its lines to no one.
    for ((i=0; i<60; i++)); do
      if grep -q '^Filtering the log data' "$log"; then break; fi
      sleep 1
    done
    sleep 2
    xcrun simctl launch "$udid" "$id"
  else
    adb shell am force-stop "$id"
    adb logcat -c
    : > "$log"
    adb logcat -s ReactNativeJS:V AndroidRuntime:E >> "$log" 2>&1 &
    stream=$!
    adb shell am start -W -n "$id/.MainActivity"
  fi
}

# Wait until the device log has a line with this text.
expect() {
  for ((i=0; i<120; i++)); do
    if grep -F "[check] $1" "$log"; then return; fi
    sleep 1
  done
  echo "The app never logged '$1'. Its log ends with:" >&2
  tail -40 "$log" >&2
  return 1
}

run() {
  if [[ $kind == expo && $target == ios ]]; then
    (cd ios && xcodebuild -quiet -workspace check.xcworkspace -scheme check -configuration "$1" -destination "id=$udid" \
      -derivedDataPath "$work/derived" ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO)
    xcrun simctl install "$udid" "$work/derived/Build/Products/$1-iphonesimulator/check.app"
  elif [[ $kind == expo ]]; then
    variant=$(tr '[:lower:]' '[:upper:]' <<< "${1:0:1}")${1:1}
    (cd android && ./gradlew ":app:install$variant" -PreactNativeArchitectures="$(adb shell getprop ro.product.cpu.abi)" --console=plain)
    adb reverse tcp:$port tcp:$port
  elif [[ $target == ios ]]; then
    cli run-ios --udid "$udid" --mode "$1" --no-packager --port $port \
      --extra-params "ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO"
    # On a slow Mac the CLI can miss the simulator in Xcode's list of devices. It
    # then installs as if on a phone, and does not fail when that fails.
    xcrun simctl install "$udid" "${built[0]}/Build/Products/$1-iphonesimulator/HelloWorld.app"
  else
    cli run-android --mode "$1" --active-arch-only --no-packager --port $port ${ANDROID_SERIAL:+--device "$ANDROID_SERIAL"}
  fi
}

# Replace the file in one step, as editors do.
label() { sed "$1" Label.js > Label.next && mv Label.next Label.js; }

ready() {
  launch
  if [[ $kind == expo ]]; then
    expect "ready $1 env"
    expect explore
  else expect "ready $1"; fi
}

# The release build ends with an uncaught error. Its stack must lead to the source.
crash() {
  for ((i=0; i<30; i++)); do
    if (( $(grep -Fc '[check] crash' "$log") >= 4 )); then break; fi
    sleep 1
  done
  [[ ! $out ]] || cp "$1" "$out/$target.map"
  node "$repo/scripts/device/crash.cjs" "$app" "$1" "$log"
}

serve() {
  # Not through cli, which would make this the process of a subshell.
  start=(node_modules/react-native/cli.js start)
  [[ $kind != expo ]] || start=(node_modules/rattlepack/hot/cli.cjs)
  node "${start[@]}" --port $port > "$work/server.log" 2>&1 &
  server=$!
  for ((i=0; i<30; i++)); do
    if curl -fs "localhost:$port/status" >/dev/null; then break; fi
    sleep 1
  done
  kill -0 "$server" 2>/dev/null || { cat "$work/server.log" >&2; return 1; }
}

# The same app takes its code from either server. They take turns, because the
# Mac may be busier at one time than at another.
edits() {
  cp "$repo/scripts/device/Timed.js" Label.js
  run Debug
  for tool in Rattlepack Metro Metro Rattlepack; do
    [[ $tool != Metro ]] || mv react-native.config.js Metro.config
    serve
    launch
    expect "ready dev"
    node "$repo/scripts/device/hmr.cjs" "$app/Label.js" "$log" "$times" "$tool"
    kill "$server"
    wait "$server" 2>/dev/null || true
    server=
    [[ $tool != Metro ]] || mv Metro.config react-native.config.js
  done
}

development() {
  serve
  run "$1"
  ready dev
  state=$(sed -n 's/.*\[check\] label one \([0-9]*\).*/\1/p' "$log" | tail -1)
  [[ $state ]] || { echo "The app logged no state" >&2; return 1; }
  label 's/label one/label two/'
  expect "label two $state"
  # A file that does not compile changes nothing, and the next save works.
  cp Label.js "$work/Label.js"
  label 's/^export default/export default (/'
  sleep 3
  sed 's/label two/label three/' "$work/Label.js" > Label.next && mv Label.next Label.js
  expect "label three $state"
}

if [[ $target == ios || $target == android ]] && lsof -nP -iTCP:$port -sTCP:LISTEN; then
  echo "Port $port is in use. Stop that server first." >&2
  exit 1
fi
case $target in
  ios)
    template
    # The CocoaPods that is installed, not the one from the Gemfile.
    rm -f Gemfile
    (cd ios && LANG=en_US.UTF-8 pod install)
    if [[ $kind != expo ]]; then
      # run-ios only finds what it built in Xcode's own folder. Remove that later,
      # and the one the project gets when it is read without its workspace.
      for source in '-workspace HelloWorld.xcworkspace' '-project HelloWorld.xcodeproj'; do
        # shellcheck disable=SC2086
        built+=("$(cd ios && xcodebuild $source -scheme HelloWorld -showBuildSettings 2>/dev/null |
          sed -n 's/^ *BUILD_DIR = \(.*\/DerivedData\/HelloWorld-[a-z]*\)\/Build\/Products$/\1/p' | head -1)")
      done
    fi
    udid=$(xcrun simctl create rattlepack-check "$(xcrun simctl list -j devicetypes runtimes | node -e '
      const {devicetypes,runtimes} = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
      const {supportedDeviceTypes} = runtimes.filter(({platform,isAvailable})=>platform==="iOS" && isAvailable).at(-1);
      const known = new Set(supportedDeviceTypes.map(({identifier})=>identifier));
      console.log(devicetypes.find(({identifier,productFamily})=>productFamily==="iPhone" && known.has(identifier)).identifier);')")
    xcrun simctl bootstatus "$udid" -b >/dev/null
    if [[ $times ]]; then edits; exit; fi
    echo "export SOURCEMAP_FILE=$work/main.jsbundle.map" >> ios/.xcode.env
    run Release
    ready release
    crash "$work/main.jsbundle.map"
    development Debug ;;
  android)
    adb get-state >/dev/null
    template
    run release
    ready release
    crash "$app/android/app/build/generated/sourcemaps/react/release/index.android.bundle.map"
    development debug ;;
  android-build)
    template
    cd android
    ./gradlew :app:assembleRelease -PreactNativeArchitectures="$abi" --console=plain
    cp app/build/outputs/apk/release/app-release.apk "$apk" ;;
  android-release)
    adb install -r "$apk"
    ready release ;;
esac
echo "Passed: $target"
