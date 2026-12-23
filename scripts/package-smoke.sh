#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
fixture=$(mktemp -d)
trap 'rm -rf "$fixture"' EXIT
archive=$(bash scripts/pack-alpha.sh "$fixture")
version=$(node -p 'require("./package.json").version')
cd "$fixture"
echo '{"private":true}' > package.json
npm install --ignore-scripts --no-audit --no-fund --omit=dev "./$archive"
pkg=node_modules/rattlepack
cli=node_modules/.bin/rattlepack
node -e 'const p = require("./node_modules/rattlepack/package.json"); if (p.license !== "MIT" || p.private || p.publishConfig.tag !== "alpha") process.exit(1)'
[[ $("$cli" --version) == "$version" ]]
cmp "$root/LICENSE" "$pkg/LICENSE"
cmp "$root/package-lock.json" "$pkg/transform-lock.json"
[[ $(cd "$pkg" && echo README*) == README.md ]]
[[ $(ls -A "$pkg/.darwin") == rattlepack ]]
cmp "$root/.darwin/rattlepack" "$pkg/.darwin/rattlepack"
for file in .github test bench package-lock.json .env; do
  [[ ! -e "$pkg/$file" ]] || { echo "Unexpected package file $file" >&2; exit 1; }
done
# The package works as it is, and setup has nothing to do.
"$cli" setup
"$cli" doctor
[[ $(ls -A "$pkg/.darwin") == rattlepack ]]
mkdir app
echo 'globalThis.probe = require("./answer")' > app/index.js
echo 'module.exports = 42' > app/answer.js
export RATTLEPACK_CACHE_DIR="$fixture/cache"
for run in first second; do
  "$cli" bundle index.js --root app --out "$run.js" --workers 1 > "$run.json"
done
cmp first.js second.js
node -e 'require("./second.js"); if (globalThis.probe !== 42 || !require("./second.json").timings.replay) process.exit(1)'
# Exercise setup's checksum verification without downloading the compiler twice.
# Built in another directory, the binary has the same bytes.
cp "$root/.darwin/rattle-aarch64-macos" "$root/.darwin/rattle-lib-aarch64-macos.tar.gz" "$pkg/.darwin/"
rm "$pkg/.darwin/rattlepack"
"$cli" setup --from-source
"$cli" doctor
cmp "$root/.darwin/rattlepack" "$pkg/.darwin/rattlepack"
echo "Installed rattlepack@$version, verified native bundle, cache replay and a build from source"
