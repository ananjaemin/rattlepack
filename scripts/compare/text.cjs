'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {extract} = require('../../graph/extract.cjs');
const {parseFlow} = require('../../transform/flow.cjs');
const {parseSync} = require('oxc-parser');
const {parsedNames} = require('../../transform/engine.cjs');
const {eraseTypeImports,required,called} = require('../../transform/erase.cjs');
const {inlinePlatform,inlineText} = require('../../transform/platform.cjs');

// What the compiler reads off the text of a file has to be what the parsers
// find. Checks that for every file of an installed app's React Native, and the
// names that a file requires for all of its packages, most of them compiled.
const modules = path.resolve(process.argv[2],'node_modules');
const counts = {required:[0,0],called:[0,0],platform:[0,0],types:[0,0]};
const parsed = call=>{ try { return call(); } catch { return null; } };

function count(name,known) {
  counts[name][1]++;
  if (known) counts[name][0]++;
  return known;
}

for (const name of fs.readdirSync(modules,{recursive:true})) {
  const file = path.join(modules,name);
  if (!name.endsWith('.js') || !fs.statSync(file).isFile()) continue;
  const source = fs.readFileSync(file,'utf8');
  if (/\b(?:import|export)\b/.test(source)) {
    const names = required(source);
    const edges = count('required',names) && parsed(()=>extract(source,file));
    for (const {request,mode} of edges ?? []) assert.equal(names.has(request),mode==='require',file+' '+request);
  } else if (/\brequire\b/.test(source)) {
    const names = called(source);
    const known = count('called',names) && parsed(()=>parsedNames(parseSync('output.js',source)));
    if (known) assert.deepEqual([...names],known,file);
  }
  if (!/^(?:react-native|@react-native\/[^/]+)\//.test(name)) continue;
  for (const platform of ['ios','android']) {
    const text = source.includes('Platform') && inlineText(source,file,platform);
    // The word sends the file to the parser.
    const marker = '\n// .select';
    if (typeof text==='string' && count('platform',true)) assert.equal(text+marker,inlinePlatform(source+marker,file,platform),file);
    else if (text===null) count('platform',false);
  }
  if (!/\bimport\s*\{\s*type/.test(source)) continue;
  const erased = eraseTypeImports(source);
  const ast = count('types',erased!==null) && parsed(()=>parseFlow(source,file));
  for (const {type,start,end,specifiers} of ast?.program.body ?? []) {
    if (type!=='ImportDeclaration') continue;
    const types = specifiers.length>0 && specifiers.every(item=>/^type/.test(item.importKind));
    const statement = source.slice(start,end);
    assert.equal(erased.slice(start,end),types ? statement.replace(/[^\r\n]/g,' ') : statement,file);
  }
}
for (const [name,[known,all]] of Object.entries(counts)) {
  assert.ok(known>all/2,name+': only '+known+' of '+all+' files');
  console.log('Read from the text, '+name+': '+known+' of '+all+', all as the parser');
}
