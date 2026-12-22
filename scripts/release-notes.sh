#!/bin/bash
# Print the title and notes for a release tag. Fail unless the tag, package.json
# and CHANGELOG.md agree on the version.
set -euo pipefail
cd "$(dirname "$0")/.."
node - "${1:?Usage: scripts/release-notes.sh v<version>}" <<'JS'
const fs = require('node:fs');
const tag = process.argv[2];
const {version} = require('./package.json');
if (tag !== 'v' + version) throw Error(`Tag ${tag} does not match package.json ${version}`);
const section = fs.readFileSync('CHANGELOG.md', 'utf8').split(/^## /m)
  .find(text => text.startsWith(version + ' · '));
if (!section) throw Error(`CHANGELOG.md has no "## ${version} · <title>" section`);
const [title, ...lines] = section.split('\n');
const notes = lines.join('\n').trim();
if (!notes) throw Error(`CHANGELOG.md has no notes for ${version}`);
console.log(title + '\n\n' + notes);
JS
