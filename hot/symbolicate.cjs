'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {decode} = require('@jridgewell/sourcemap-codec');
const {codeFrame} = require('./errors.cjs');
const {evaluated} = require('./runtime.cjs');
const {sourceFiles,contents} = require('../bundle/sources.cjs');

const KEPT = {bundles:4,updates:500};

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

// The first line of every module in a bundle, then the first one after them.
function positions({pre,modules}) {
  let start = lines(pre);
  const starts = modules.map(([,code])=>{
    const first = start;
    start += lines(code);
    return first;
  });
  return [...starts,start];
}

// Finds the source of a position in the running app. Builds and updates carry
// no source maps, because a map costs time on every edit and few are ever read.
// Instead this keeps the code that the app received. It compiles a file again,
// with a map, when an error points into it. The same source compiles to the same
// code, so different code means that the file has changed since. The answer is
// then the file without a line, because the line could be wrong.
function createSymbolicator(root) {
  const bundles = new Map(), updates = new Map();
  const internal = internals(root);

  // `code` makes the text of the bundle again.
  function served(platform,{revision,sections:{pre,modules},paths},transform,code) {
    bundles.delete(revision);
    bundles.set(revision,{platform,pre,paths,transform,code,modules:modules.slice(),maps:new Map()});
    const old = [...bundles.keys()].filter(key=>bundles.get(key).platform===platform).slice(0,-KEPT.bundles);
    for (const key of old) bundles.delete(key);
  }

  function updated({revision,paths,files},modules,transform) {
    for (const [id,code] of modules) {
      const file = paths.get(id);
      updates.set(revision+'/'+id,{file,code,source:files.get(file)?.source,transform,maps:new Map()});
    }
    for (const key of updates.keys()) {
      if (updates.size <= KEPT.updates) break;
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
    const params = parsed.searchParams;
    const bundle = parsed.pathname.endsWith('.bundle') && (bundles.get(params.get('revision')) ??
      [...bundles.values()].findLast(({platform})=>platform===params.get('platform')));
    if (!bundle) return null;
    bundle.starts ??= positions(bundle);
    const {starts} = bundle;
    if (line < starts[0] || line >= starts.at(-1)) return {runtime:true};
    let low = 0, high = bundle.modules.length-1;
    while (low < high) {
      const middle = Math.ceil((low+high)/2);
      if (starts[middle] <= line) low = middle;
      else high = middle-1;
    }
    const [id,code] = bundle.modules[low];
    return {file:bundle.paths.get(id),code,transform:bundle.transform,maps:bundle.maps,line:line-starts[low]};
  }

  async function map({file,code,source,transform}) {
    try {
      source ??= await fs.promises.readFile(file,'utf8');
      const output = await transform(file,source,true);
      if (!output.sourcemap || !code.startsWith(output.code.slice(0,-2))) return null;
      const sourcemap = typeof output.sourcemap === 'string' ? JSON.parse(output.sourcemap) : output.sourcemap;
      const {mappings} = sourcemap;
      const files = sourceFiles(file,sourcemap);
      return {files,contents:[source,...files.slice(1).map(contents)],sourcemap,offset:output.compact ? 0 : 1,
        mappings:typeof mappings === 'string' ? decode(mappings) : mappings};
    } catch { return null; }
  }

  function mapped(mod) {
    const {code,maps} = mod;
    if (!maps.has(code)) maps.set(code,map(mod));
    return maps.get(code);
  }

  async function locate(frame) {
    if (typeof frame.file !== 'string' || !Number.isInteger(frame.lineNumber)) return {frame};
    const mod = find(frame.file,frame.lineNumber-1);
    if (!mod) return {frame};
    if (mod.runtime) return {frame:{...frame,collapse:true}};
    const {file} = mod;
    const result = {...frame,file,lineNumber:null,column:null,collapse:internal.test(file)};
    // An asset or a JSON file has no code of its own.
    if (!/\.[cm]?[jt]sx?$/.test(file)) return {frame:result};
    const found = await mapped(mod);
    const row = found?.mappings[mod.line-found.offset] ?? [];
    const segment = row.findLast(([column])=>column <= (frame.column ?? 0)) ?? row[0];
    if (!segment || segment.length < 4) return {frame:result};
    const origin = found.files[segment[1]];
    return {frame:{...result,file:origin,lineNumber:segment[2]+1,column:segment[3],collapse:internal.test(origin)},
      source:found.contents[segment[1]]};
  }

  async function symbolicate(stack) {
    const found = await Promise.all(stack.map(locate));
    const located = found.filter(({source})=>source != null);
    const top = located.find(({frame})=>!frame.collapse) ?? located[0];
    return {stack:found.map(({frame})=>frame),codeFrame:top ? {
      content:codeFrame(top.source,top.frame.lineNumber,top.frame.column),
      location:{row:top.frame.lineNumber,column:top.frame.column},fileName:top.frame.file} : null};
  }

  // Metro names the sources this way. A breakpoint belongs to the name, so an
  // update needs the same one as the bundle.
  function section(files,line,map,sourcesContent) {
    const ignored = [...files.keys()].filter(i=>/\/node_modules\//.test(files[i]));
    const sources = files.map(file=>{
      const name = path.relative(root,file);
      return name.startsWith('..') ? file : '/[metro-project]/'+name;
    });
    return {offset:{line,column:0},map:{...map,sources,sourcesContent,ignoreList:ignored,x_google_ignoreList:ignored}};
  }

  async function updateMap(key) {
    const mod = updates.get(key);
    const found = mod && await mapped(mod);
    if (!found) return null;
    return JSON.stringify({version:3,sections:[section(found.files,found.offset,found.sourcemap,found.contents)]});
  }

  // DevTools reads one map for the whole bundle, which takes a build with maps.
  // Files that changed since the app loaded them are left out, as above.
  async function bundleMap(revision,build) {
    const bundle = bundles.get(revision);
    if (!bundle) return null;
    const {sections,paths,map} = await build(bundle.platform);
    const compiled = new Map(), starts = positions(sections);
    const maps = new Map(JSON.parse(map).sections.map(section=>[path.resolve(root,section.map.sources[0]),section]));
    for (const [i,[id,code]] of sections.modules.entries()) compiled.set(paths.get(id),{code,start:starts[i]});
    bundle.starts ??= positions(bundle);
    const found = [];
    for (const [i,[id,code]] of bundle.modules.entries()) {
      const file = bundle.paths.get(id);
      const current = maps.has(file) && compiled.get(file);
      if (!current || current.code !== code) continue;
      const {offset,map} = maps.get(file);
      found.push(section(map.sources.map(name=>path.resolve(root,name)),bundle.starts[i]+offset.line-current.start,
        map,map.sourcesContent));
    }
    return JSON.stringify({version:3,sections:found});
  }

  // The debugger reads the code of the running app from the server.
  function script({update,revision,host}) {
    if (!update) return bundles.get(revision)?.code(host);
    const mod = updates.get(update);
    return mod && evaluated(mod.code,'http://'+host+'/rattle-hot/'+update);
  }

  return {served,updated,symbolicate,updateMap,bundleMap,script};
}

module.exports = {createSymbolicator};
