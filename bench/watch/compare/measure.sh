#!/bin/bash
# Run from a checkout with dependencies and the Rattle binary built.
set -euo pipefail
cd "$(dirname "$0")/../../.."
export NODE_ENV=production
bench=bench/watch/compare
d=$(mktemp -d)
d=$(cd "$d" && pwd -P)
cleanup() {
  if [[ -d "$d/old" || -f "$d/compare" ]]; then watchman watch-del "$d/app" >/dev/null 2>&1 || true; fi
  rm -rf "$d"
}
trap cleanup EXIT
mkdir "$d/app"
cp "$bench"/fixture/{package*.json,*.js,.watchmanconfig} "$d/app/"
node -e "process.stdout.write(require('./$bench/edits.cjs')[0].source)" > "$d/app/index.js"
(cd "$d/app" && npm ci --ignore-scripts --no-fund --no-audit >&2)
if [[ ${1:-} == first-import ]]; then
  for i in {1..10}; do
    node "$bench/run.cjs" rp "$d/app" > "$d/rp$i.json"
  done
  node "$bench/verify.cjs" "$d/app" "$d/rp1.json"
  node - "$d" "$bench" <<'JS'
const [dir,bench] = process.argv.slice(2);
const {summary} = require('./'+bench+'/summary.cjs');
const old = ['first-import','first-import-repeat'].flatMap(name=>require('./'+bench+'/'+name+'.json').runs.rp);
const rp = old.map((_,i)=>require(dir+'/rp'+(i+1)+'.json'));
console.log(JSON.stringify({summary:summary({old,rp}),runs:{old,rp}},null,2));
JS
  exit
fi
command -v watchman >/dev/null
if [[ ${1:-} == compare ]]; then
  touch "$d/compare"
  orders=("rp metro repack" "metro repack rp" "repack rp metro" "repack metro rp" "metro rp repack" "rp repack metro" "metro repack rp" "repack rp metro" "rp metro repack" "repack metro rp")
else
mkdir "$d/old"
git archive 208ce18475892555c0dd9f60b78555f1dfed1c47 | tar xf - -C "$d/old"
ln -s "$PWD/node_modules" "$d/old/node_modules"
mkdir "$d/old/.darwin"
./rattle-darwin build "$d/old/src/main.rt" -o "$d/old/.darwin/rattlepack" >&2
orders=("repack old rp metro" "old metro repack rp" "metro rp old repack" "rp repack metro old" "repack metro old rp")
fi
for i in "${!orders[@]}"; do
  for engine in ${orders[$i]}; do
    echo "Round $((i+1)) $engine" >&2
    out="$d/$engine$((i+1)).json"
    case "$engine" in
      repack) node "$bench/repack.cjs" "$d/app" > "$out" ;;
      old) node "$bench/run.cjs" old "$d/app" "$d/old/bundle/cli.cjs" > "$out" ;;
      metro) node "$bench/run.cjs" metro "$d/app" > "$out"
        watchman watch-del "$d/app" >/dev/null ;;
      *) node "$bench/run.cjs" "$engine" "$d/app" > "$out" ;;
    esac
  done
done
node "$bench/verify.cjs" "$d/app" "$d/rp1.json"
node "$bench/summary.cjs" "$d"
