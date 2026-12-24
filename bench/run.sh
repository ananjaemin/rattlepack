#!/bin/bash
# Measure one benchmark of the README again and write the result into its tables and
# charts: npm run bench -- apps|watch|size
# It runs code of the apps, so use a machine you trust them on.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
case ${1-} in
  apps)
    # An hour on a quiet Mac, and much longer on a busy one. APPS keeps the installed apps, and an interrupted run goes on.
    apps=${APPS:-$work/apps}
    [[ -d $apps/rocket ]] || bash bench/apps/prepare.sh "$apps"
    node bench/apps/run.cjs "$apps" 5 "$apps/results.json"
    cp "$apps/results.json" bench/apps/results.json ;;
  watch)
    bash bench/watch/compare/measure.sh compare > "$work/compare.json"
    cp "$work/compare.json" bench/watch/compare/compare.json ;;
  size)
    bash bench/production.sh rocket-full > "$work/full-app.json"
    cp "$work/full-app.json" bench/full-app.json ;;
  *) echo 'Usage: npm run bench -- apps|watch|size' >&2; exit 1 ;;
esac
node bench/tables.cjs
