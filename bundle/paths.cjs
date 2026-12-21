'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Resolve symlinked ancestors even before the output directory exists.
function canonical(file) {
  const absolute = path.resolve(file);
  const tail = [];
  let current = absolute;
  while (true) {
    try { return path.join(fs.realpathSync.native(current), ...tail.reverse()); }
    catch (error) {
      if (error.code !== 'ENOENT' || current === path.dirname(current)) throw error;
      if (fs.lstatSync(current, {throwIfNoEntry:false})?.isSymbolicLink())
        throw Error('Dangling output symlink: ' + current);
      tail.push(path.basename(current));
      current = path.dirname(current);
    }
  }
}

function checkOutputs(entry, outputs, watchRoots = []) {
  const key = file => canonical(file).normalize('NFC').toLowerCase();
  const names = outputs.map(key);
  if (new Set([key(entry), ...names]).size !== names.length + 1)
    throw Error('Use distinct input and output paths');
  for (const root of watchRoots.map(key)) {
    if (names.some(file => file === root || file.startsWith(root + path.sep)))
      throw Error('Watch mode requires outputs outside watched roots');
  }
}

module.exports = {checkOutputs};
