#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .darwin
cd .darwin
url=https://github.com/punnerud/rattle/releases/download/rattle-native-aarch64-macos-2026-12-20
stage=$(mktemp -d ./install.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
fetch() {
    if [[ -f $1 ]] && echo "$2  $1" | shasum -a 256 -c - >/dev/null 2>&1; then
        return
    fi
    curl --proto '=https' -fsSL --retry 2 "$url/$1" -o "$stage/$1"
    echo "$2  $stage/$1" | shasum -a 256 -c -
    mv "$stage/$1" "$1"
}
fetch rattle-aarch64-macos 5b3a72f703b4e45b33d2905344ba993d4a5e89c6a2ac9516c8640ddf89dd7e9d
fetch rattle-lib-aarch64-macos.tar.gz c92329511aea83e013bb29372e4641d89cae61e0d5071bd600dfa579e739a7e3
chmod +x rattle-aarch64-macos
tar -xzf rattle-lib-aarch64-macos.tar.gz -C "$stage"
rm -rf rattle-lib-aarch64-macos
mv "$stage/rattle-lib-aarch64-macos" .
file rattle-aarch64-macos
