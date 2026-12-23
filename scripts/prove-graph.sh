#!/bin/bash
# Check the actual module compiled into graph-core as a standalone crate.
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
bash "$source_dir/tools/prove/rattle-prove" --source "$source_dir" --rattle "$compiler" \
  --cache "${RATTLE_PROVE_CACHE:-$PWD/.darwin/proof-cache}" --work "$PWD/.darwin/graph-proof" \
  --threads 3 --prove-only --proof graph_rules/Lib.antt=verification/proofs/Lib.antt \
  --proof graph_rules/Reach.antt=verification/proofs/Reach.antt \
  --proof graph_rules/Incremental.antt=verification/proofs/Incremental.antt \
  --proof graph_rules/Resolution.antt=verification/proofs/Resolution.antt \
  --proof graph_rules/Stream.antt=verification/proofs/Stream.antt \
  --proof graph_rules/Reuse.antt=verification/proofs/Reuse.antt \
  graph_rules=src/graph_rules.rt
