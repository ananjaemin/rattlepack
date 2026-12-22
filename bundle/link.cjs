'use strict';
const {run} = require('../graph/native.cjs');

function link(entry, {pre, post, modules}, references, cache) {
  const header = [[entry, Buffer.byteLength(pre), Buffer.byteLength(post)].join(' ')];
  const parts = [pre];
  for (const [id, code] of modules) {
    if (!Number.isSafeInteger(id)) throw Error('Expected numeric Metro module IDs');
    const deps = references.get(id);
    if (!deps) throw Error('Unknown Metro module ' + id);
    header.push([id, Buffer.byteLength(code), ...deps].join(' '));
    parts.push(code);
  }
  parts.push(post);
  const input = Buffer.from(header.join('\n') + '\n\n' + parts.join(''));
  if (cache?.linked?.input.equals(input)) return cache.linked.code;
  const code = run(['link'], input, input.length + 65536);
  if (cache) cache.linked = input.length <= 16 * 1024 * 1024 ? {input,code} : undefined;
  return code;
}

module.exports = {link};
