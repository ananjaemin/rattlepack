'use strict';
const {run} = require('../graph/native.cjs');

// The modules in the order of the bundle. The native linker checks that every
// ID is unique and that every reference has a module.
function order(entry, modules, references) {
  const used = new Set([entry]), slots = new Map();
  for (const [i, [id]] of modules.entries()) {
    if (!Number.isSafeInteger(id)) throw Error('Expected numeric Metro module IDs');
    const deps = references.get(id);
    if (!deps) throw Error('Unknown Metro module ' + id);
    for (const dep of deps) used.add(dep);
    slots.set(id, i);
  }
  const input = Buffer.from([...used].join(' ') + '\n' + modules.map(([id]) => id).join(' ') + '\n');
  const ids = run(['link'], input, input.length + 65536).split('\n').slice(0, -1);
  if (ids.length !== modules.length) throw Error('Unexpected bundle layout');
  return ids.map(id => modules[slots.get(Number(id))]);
}

function link(entry, {pre, post, modules}, references) {
  const code = order(entry, modules, references).map(([, code]) => code);
  return [pre, ...code, post].filter(Boolean).join('\n');
}

module.exports = {link, order};
