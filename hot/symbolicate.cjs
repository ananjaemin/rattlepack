'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {decode} = require('@jridgewell/sourcemap-codec');
const {codeFrame} = require('./errors.cjs');

const KEPT = 500;

// LogBox folds the frames that React Native lists as its own.
function internals(root) {
  let listed = [];
  try {
    const file = createRequire(path.join(root,'package.json')).resolve('@react-native/metro-config/package.json');
    listed = JSON.parse(fs.readFileSync(path.join(path.dirname(file),'dist/internalCallsites.json'),'utf8'));
  } catch { /* Older versions keep the list in their code. */ }
  return new RegExp(['/node_modules/(@swc/helpers|react|react-native|scheduler)/',...listed].join('|'));
}

const lines = code => code.split('\n').length;

// Finds the source of a position in the running app. Builds and updates carry
// no source maps, because a map costs time on every edit and few are ever read.
// Instead this keeps the code that the app received. It compiles a file again,
// with a map, when an error points into it. The same source compiles to the same
// code, so different code means that the file has changed since. The answer is
// then the file without a line, because the line could be wrong.
function createSymbolicator(root) {
  const bundles = new Map(), updates = new Map();
  const internal = internals(root);

  function served(platform,{sections:{pre,modules},paths},transform) {
    bundles.set(platform,{pre,paths,transform,modules:modules.slice(),maps:new Map()});
  }

  function updated({revision,paths,files},modules,transform) {
    for (const [id,code] of modules) {
      const file = paths.get(id);
      updates.set(revision+'/'+id,{file,code,source:files.get(file).source,transform,maps:new Map()});
    }
    for (const key of updates.keys()) {
      if (updates.size <= KEPT) break;
      updates.delete(key);
    }
  }

  function find(url,line) {
    let parsed;
    try { parsed = new URL(url); } catch { return null; }
    const update = /^\/rattle-hot\/([^/]+\/-?\d+)\.js$/.exec(parsed.pathname);
    if (update) {
      const mod = updates.get(update[1]);
      return mod && {...mod,line};
    }
    const bundle = parsed.pathname.endsWith('.bundle') && bundles.get(parsed.searchParams.get('platform'));
    if (!bundle) return null;
    if (!bundle.starts) {
      let start = lines(bundle.pre);
      bundle.starts = bundle.modules.map(([,code])=>{
        const first = start;
        start += lines(code);
        return first;
      });
      bundle.end = start;
    }
    if (line < bundle.starts[0] || line >= bundle.end) return {runtime:true};
    let low = 0, high = bundle.starts.length-1;
    while (low < high) {
      const middle = Math.ceil((low+high)/2);
      if (bundle.starts[middle] <= line) low = middle;
      else high = middle-1;
    }
    const [id,code] = bundle.modules[low];
    return {...bundle,file:bundle.paths.get(id),code,line:line-bundle.starts[low]};
  }

  async function map({file,code,source,transform}) {
    try {
      source ??= await fs.promises.readFile(file,'utf8');
      const output = await transform(file,source,true);
      if (!output.sourcemap || !code.startsWith(output.code.slice(0,-2))) return null;
      const {mappings} = typeof output.sourcemap === 'string' ? JSON.parse(output.sourcemap) : output.sourcemap;
      return {source,offset:output.compact ? 0 : 1,mappings:typeof mappings === 'string' ? decode(mappings) : mappings};
    } catch { return null; }
  }

  async function locate(frame) {
    if (typeof frame.file !== 'string' || !Number.isInteger(frame.lineNumber)) return {frame};
    const mod = find(frame.file,frame.lineNumber-1);
    if (!mod) return {frame};
    if (mod.runtime) return {frame:{...frame,collapse:true}};
    const {file,code,maps} = mod;
    const result = {...frame,file,lineNumber:null,column:null,collapse:internal.test(file)};
    // An asset or a JSON file has no code of its own.
    if (!/\.[cm]?[jt]sx?$/.test(file)) return {frame:result};
    if (!maps.has(code)) maps.set(code,map(mod));
    const found = await maps.get(code);
    const row = found?.mappings[mod.line-found.offset] ?? [];
    const segment = row.findLast(([column])=>column <= (frame.column ?? 0)) ?? row[0];
    if (!segment || segment.length < 4) return {frame:result};
    return {frame:{...result,lineNumber:segment[2]+1,column:segment[3]},source:found.source};
  }

  async function symbolicate(stack) {
    const found = await Promise.all(stack.map(locate));
    const located = found.filter(({source})=>source !== undefined);
    const top = located.find(({frame})=>!frame.collapse) ?? located[0];
    return {stack:found.map(({frame})=>frame),codeFrame:top ? {
      content:codeFrame(top.source,top.frame.lineNumber,top.frame.column),
      location:{row:top.frame.lineNumber,column:top.frame.column},fileName:top.frame.file} : null};
  }

  return {served,updated,symbolicate};
}

module.exports = {createSymbolicator};
