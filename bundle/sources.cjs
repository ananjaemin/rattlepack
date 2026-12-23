'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {envFile} = require('../standalone/expo.cjs');

// A map names the compiled file first. The files that Worklets writes also name
// the file that the worklet comes from.
function sourceFiles(file, {sources}) {
  return sources.map((name,i)=>i===0 ? file : path.resolve(path.dirname(file),name));
}

function contents(file) {
  // Expo reads these in development, and only some of the values are public.
  if (envFile.test(file)) return null;
  try { return fs.readFileSync(file,'utf8'); }
  catch { return null; }
}

// These come with Rattlepack. Where that is installed must not change the map.
const helpers = path.dirname(require.resolve('@swc/helpers/package.json'))+path.sep;
const label = (root,file)=>file.startsWith(helpers) ? 'node_modules/@swc/helpers/'+file.slice(helpers.length) : path.relative(root,file);

// One section of an indexed map. `source` is the text that was compiled, if the
// map only names that file.
function section(root,file,map,source) {
  const files = sourceFiles(file,map);
  return JSON.stringify({...map,sources:files.map(name=>label(root,name)),
    sourcesContent:files.map((name,i)=>i===0 && source!==undefined ? (envFile.test(name) ? null : source) : contents(name))});
}

const lengths = new WeakMap();
function lineCount(output) {
  let count = lengths.get(output);
  if (!count) {
    count = output.code.split('\n').length;
    lengths.set(output,count);
  }
  return count;
}

// The indexed map of a bundle, with one section per module. `line` is the first
// one after the prelude.
function indexedMap(root,line,modules) {
  const parts = [];
  for (const {path:file,output} of modules) {
    const map = output.section ?? (output.sourcemap && Buffer.from(section(root,file,output.sourcemap)));
    // Every factory that is not compact starts with a line of its own.
    if (map) parts.push(Buffer.from((parts.length ? '},' : '')+'{"offset":{"line":'+(line+(output.compact?0:1))+',"column":0},"map":'),map);
    line += lineCount(output);
  }
  return Buffer.concat([Buffer.from('{"version":3,"sections":['),...parts,Buffer.from(parts.length ? '}]}' : ']}')]);
}

module.exports = {sourceFiles, contents, section, indexedMap};
