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

const normalize = file => file.normalize('NFC').toLowerCase();
const key = file => normalize(canonical(file));

function checkOutputs(entry, outputs, watchRoots = []) {
  const names = outputs.map(key);
  if (new Set([key(entry), ...names]).size !== names.length + 1)
    throw Error('Use distinct input and output paths');
  for (const root of watchRoots.map(key)) {
    if (names.some(file => file === root || file.startsWith(root + path.sep)))
      throw Error('Watch mode requires outputs outside watched roots');
  }
}

// A writer replaces a final symlink by rename. Resolve only the parent
// directories so the URL points to the actual destination after writing.
function mapUrl(out, sourceMap) {
  const base = canonical(path.dirname(out));
  const target = path.join(canonical(path.dirname(sourceMap)), path.basename(sourceMap));
  return path.relative(base,target).split(path.sep).map(encodeURIComponent).join('/');
}

// Metro graph paths are resolved absolute filenames. Only existing outputs
// can overwrite a source, so skip walking the graph for new output files.
function protectSources(graph, files) {
  const existing = files.filter(file => file && fs.existsSync(file));
  if (!existing.length) return;
  const targets = new Set(existing.flatMap(file => [normalize(path.resolve(file)),key(file)]));
  for (const module of graph.dependencies.values()) {
    if (targets.has(normalize(module.path)))
      throw Error('Output would overwrite a bundled source: ' + module.path);
  }
}

module.exports = {checkOutputs, mapUrl, protectSources};
