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

module.exports = {sourceFiles, contents};
