#!/bin/bash
# Download the three apps that run.cjs builds: bash bench/apps/prepare.sh DIR
# They run their own code while building, so use a machine you trust them on.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
mkdir -p "$1"
cd "$1"
tar -xzf "$(npm pack --silent @react-native-community/template@0.89.1)"
mv package/template template
rm -rf package
tar -xzf "$(npm pack --silent expo-template-default@58.0.41)"
mv package expo
mkdir rocket
curl -fsSL https://codeload.github.com/RocketChat/Rocket.Chat.ReactNative/tar.gz/69a5449809c7211b8b4aca1c471413484a28454e |
  tar -xz --strip-components=1 -C rocket
install=(npm install --ignore-scripts --no-audit --no-fund)
(cd template && "${install[@]}" && "${install[@]}" -D @react-native-swc/core@0.2.0 rollipop@1.0.0-beta.6)
(cd expo && "${install[@]}" && "${install[@]}" -D @react-native-swc/core@0.2.0 @react-native-swc/worklets-plugin@0.2.0)
(cd rocket && npx --yes pnpm@10.33.4 install --frozen-lockfile --ignore-scripts && node node_modules/patch-package/index.js --error-on-fail)
node "$here/configure.cjs" "$PWD"
