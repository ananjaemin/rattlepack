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
  npm install --ignore-scripts --no-audit --no-fund >&2
)
node bench/resolve.cjs "$fixture/package/template"
