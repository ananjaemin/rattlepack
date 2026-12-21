#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
[[ $(./rattle-darwin run examples/hello.rt) == 'Hello from Rattle Darwin!' ]]
bin="$tmp/native resolver"
./rattle-darwin build examples/resolve.rt -o "$bin"
file "$bin" | grep 'Mach-O 64-bit executable arm64'
codesign --verify "$bin"
base="$tmp/My Button"
touch "$base.ios.tsx" "$base.native.tsx" "$base.tsx"
[[ $("$bin" "$base" ios) == "$base.ios.tsx" ]]
[[ $("$bin" "$base" android) == "$base.native.tsx" ]]
rm "$base.native.tsx"
[[ $("$bin" "$base" android) == "$base.tsx" ]]
status=0
"$bin" "$tmp/missing" ios || status=$?
[[ $status == 1 ]]
echo 'fn main( {' > "$tmp/bad.rt"
if ./rattle-darwin build "$tmp/bad.rt" -o "$bin" 2>"$tmp/log"; then exit 1; fi
[[ $("$bin" "$base" ios) == "$base.ios.tsx" ]]
echo 'Native smoke tests passed'
