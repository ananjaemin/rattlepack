#!/bin/bash
# Check the modules with proofs that are compiled into the native binary, each as
# a crate of its own. An argument selects one of them, graph_rules or linker.
# PROOF_SOURCES names a changed copy of this checkout, for prove-wrong.cjs.
set -euo pipefail
cd "$(dirname "$0")/.."
compiler="$PWD/.darwin/rattle-aarch64-macos"
[[ -x "$compiler" ]] || { echo 'Run ./rattle-darwin setup first' >&2; exit 1; }
revision=07a12b43d647f6d9bffb1625e9fc3f532fa7367e
source_dir=${RATTLE_SOURCE:-"$PWD/.darwin/proof-$revision/rattle"}
if [[ ! -d "$source_dir" && -z ${RATTLE_SOURCE:-} ]]; then
  stage=$(mktemp -d .darwin/proof-install.XXXXXXXX)
  trap 'rm -rf "$stage"' EXIT
  # The second address holds an unmodified copy of the same archive.
  for url in "https://codeload.github.com/punnerud/rattle/tar.gz/$revision" \
    "https://github.com/ananjaemin/rattlepack/releases/download/toolchain-rattle-2026-12-20/rattle-source-${revision:0:12}.tar.gz"; do
    if curl --proto '=https' -fsSL --retry 2 "$url" -o "$stage/source.tgz" &&
      echo "451cb6bf814df1dfde9a27ff4f40e99ed15207f668a56880b17c82cbd1d38123  $stage/source.tgz" | shasum -a 256 -c -; then
      break
    fi
    echo "Could not get a valid source archive from $url" >&2
    rm -f "$stage/source.tgz"
  done
  mkdir "$stage/source"
  tar -xzf "$stage/source.tgz" --strip-components=1 -C "$stage/source"
  mv "$stage/source" ".darwin/proof-$revision"
fi
cache=${RATTLE_PROVE_CACHE:-$PWD/.darwin/proof-cache}
prover="$source_dir/tools/prove/rattle-prove"
if [[ -z ${PROVE_LIBRARY:-} ]]; then
  # The linker uses Rattle's core library. Its own proofs come from the same archive.
  # Checking them again takes about 9 GB of memory, so only read its contracts.
  mkdir -p "$cache"
  sed -E 's/^  run "\$name" (theorem|typing) /  [ "$(get "$name" library)" = 1 ] || &/' "$prover" > "$cache/rattle-prove"
  [[ $(diff "$prover" "$cache/rattle-prove" | grep -c '^>') == 2 ]] || { echo 'Unexpected prover' >&2; exit 1; }
  prover="$cache/rattle-prove"
else
  cache="$cache/library"
fi
sources=${PROOF_SOURCES:-$PWD}
only=${1:-}
arguments=() crates=()
if [[ $only != linker ]]; then
  for file in "$sources"/verification/proofs/*.antt; do
    arguments+=(--proof "graph_rules/${file##*/}=$file")
  done
  crates+=("graph_rules=$sources/src/graph_rules.rt")
fi
if [[ $only != graph_rules ]]; then
  for file in "$sources"/verification/linker/proofs/*.antt; do
    arguments+=(--proof "linker/${file##*/}=$file")
  done
  arguments+=(--spec "linker/Lib.antt=$sources/verification/linker/specs/Lib.antt")
  crates+=("linker=$sources/src/linker.rt,core")
fi
bash "$prover" --source "$source_dir" --rattle "$compiler" --cache "$cache" \
  --work "${PROOF_WORK:-$PWD/.darwin/graph-proof}" --threads "${PROOF_THREADS:-3}" --prove-only \
  "${arguments[@]}" "${crates[@]}"
