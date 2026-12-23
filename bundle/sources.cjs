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

// One section of an indexed map. `source` is the text that was compiled, if the
// map only names that file.
function section(root,file,map,source) {
  const files = sourceFiles(file,map);
  return JSON.stringify({...map,sources:files.map(name=>path.relative(root,name)),
    sourcesContent:files.map((name,i)=>i===0 && source!==undefined ? (envFile.test(name) ? null : source) : contents(name))});
}

module.exports = {sourceFiles, contents, section};
