#!/bin/bash
# Build in a disposable directory. Never remove the checkout's private guard.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-dist}
mkdir -p "$out"
out=$(cd "$out" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

# The package contains the native binary. The release workflow builds it on a Mac
# and packs on Linux, where the compiler does not run.
if [[ $(uname -sm) == 'Darwin arm64' && -x .darwin/rattle-aarch64-macos ]]; then
  ./rattle-darwin build src/main.rt -o .darwin/rattlepack
fi
[[ -x .darwin/rattlepack && $(file .darwin/rattlepack) == *Mach-O*arm64* ]] ||
  { echo 'Build .darwin/rattlepack on Apple Silicon first' >&2; exit 1; }

# Let npm select the package.json allowlist. npm excludes package-lock.json,
# so stage a copy under the name read by the transform cache.
archive=$(npm pack --silent --ignore-scripts --pack-destination "$stage")
tar -xzf "$stage/$archive" -C "$stage"
cp package-lock.json "$stage/package/transform-lock.json"
# npm shows whichever README it finds first, so ship only the English one.
rm "$stage"/package/README.*.md
(
  cd "$stage/package"
  node <<'JS'
const fs = require('node:fs');
const pkg = require('./package.json');
const lock = require('./transform-lock.json');
if (!pkg.private || !/^\d+\.\d+\.\d+-alpha\.\d+$/.test(pkg.version) ||
    lock.version !== pkg.version || pkg.publishConfig.tag !== 'alpha') {
  throw Error('Expected a private alpha checkout with a matching lockfile');
}
delete pkg.private;
delete pkg.scripts;
delete pkg.devDependencies;
fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');
JS
  npm pack --silent --ignore-scripts --pack-destination "$out"
)
