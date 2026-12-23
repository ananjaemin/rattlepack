'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {incremental} = require('../bundle/incremental.cjs');
const {bundle,createBundler} = require('../bundle/index.cjs');

// Random saves, renames, deletes and package.json edits. After each batch the
// watch session and the cached bundler must agree with a build from nothing:
// the same bytes, or an error from all three.
const seeds = Number(process.env.RATTLEPACK_FUZZ_SEEDS ?? 10);
const first = Number(process.env.RATTLEPACK_FUZZ_FIRST ?? 1);
const steps = Number(process.env.RATTLEPACK_FUZZ_STEPS ?? 20);

const names = ['a','b','c','d'];
const variants = ['.js','.ios.js','.native.js','.ts','.json','/index.js','/index.ios.js'];
const packages = ['p','q'];

function randomizer(seed) {
  let state = seed >>> 0;
  const below = n=>{
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ state >>> 15,state | 1);
    t ^= t + Math.imul(t ^ t >>> 7,t | 61);
    return ((t ^ t >>> 14) >>> 0) % n;
  };
  return {below,pick:list=>list[below(list.length)],chance:percent=>below(100)<percent};
}

function editor(root,{below,pick,chance}) {
  const files = new Map();
  const history = [];
  const at = name=>path.join(root,name);
  let count = 0;

  function write(name,text) {
    // A file and a directory cannot share a name.
    for (let dir=path.dirname(name);dir!=='.';dir=path.dirname(dir)) if (files.has(dir)) return false;
    const existed = files.has(name);
    fs.mkdirSync(path.dirname(at(name)),{recursive:true});
    fs.writeFileSync(at(name),text);
    files.set(name,text);
    history.push([name,text]);
    return existed;
  }
  function remove(name) {
    fs.rmSync(at(name));
    files.delete(name);
  }
  function request(from) {
    if (chance(25)) return pick([...packages,'p/sub','q/lib/x','p/lib/x.js']);
    const known = names.filter(name=>variants.some(ext=>files.has('src/'+name+ext)));
    const target = chance(4) || !known.length ? pick(names) : pick(known);
    let local = path.relative(path.dirname(from),'src/'+target);
    if (!local.startsWith('.')) local = './'+local;
    return local+(chance(8) ? '.js' : '');
  }
  function source(name) {
    const value = 100+below(900);
    if (name.endsWith('.json')) return JSON.stringify({value});
    const lines = [];
    const inPackage = name.startsWith('node_modules/');
    // The entry always imports, or most edits would touch nothing in the bundle.
    for (let i=name==='index.js' ? 2+below(2) : below(3);i>0;i--) {
      const target = inPackage ? pick(chance(80) ? ['./x','./sub'] : packages) : request(name);
      lines.push(pick([`import v${i} from ${JSON.stringify(target)}; globalThis.r=[v${i}];`,
        `globalThis.r=require(${JSON.stringify(target)});`,
        `export * from ${JSON.stringify(target)};`]));
    }
    lines.push(`export const n${below(3)}=${value};`);
    return lines.join('\n')+'\n';
  }
  function manifest() {
    const data = {};
    const file = ()=>pick(['./index.js','./lib/x.js','./sub.js']);
    if (chance(50)) data.main = pick([file(),'lib/x','./lib']);
    if (chance(30)) data['react-native'] = chance(50) ? file() : {[file()]:pick([false,file()])};
    if (chance(20)) data.browser = {[pick(['./index.js','q'])]:pick([false,'./sub.js'])};
    if (chance(30)) data.exports = {'.':chance(50) ? file() : {import:file(),require:file()},
      './sub':'./sub.js','./lib/*':chance(70) ? './lib/*.js' : null};
    return JSON.stringify(data);
  }

  const fresh = ()=>'src/'+pick(names)+pick(variants);
  // A file that takes over an import without a change to any existing file.
  const shadow = ()=>{
    const open = [...files.keys()].filter(name=>name.startsWith('src/'))
      .map(name=>name.replace(/(\/index)?(\.\w+)+$/,'')).flatMap(name=>['.ios.js','.native.js','.js'].map(ext=>name+ext))
      .filter(name=>!files.has(name));
    return open.length ? pick(open) : fresh();
  };
  const local = ()=>pick([...files.keys()].filter(name=>name.startsWith('src/') || name==='index.js'));
  const vendor = ()=>pick([...files.keys()].filter(name=>name.startsWith('node_modules/') && !name.endsWith('package.json')));

  // Each action reports the file it saved in place, or null for anything a
  // watcher delivers as a rename.
  const inPlace = (name,text)=>write(name,text) ? name : null;
  const actions = [
    [30,()=>{ const name = local(); return inPlace(name,source(name)); }],
    [15,()=>{
      const name = local();
      return inPlace(name,files.get(name).replace(/\d{3}/,()=>String(100+below(900))));
    }],
    [12,()=>{ const name = fresh(); return inPlace(name,source(name)); }],
    [12,()=>{ const name = shadow(); return inPlace(name,source(name)); }],
    [8,()=>{ const name = local(); if (name!=='index.js') remove(name); return null; }],
    [8,()=>{
      const from = local(), to = fresh();
      if (from==='index.js' || from===to || files.has(to)) return null;
      const text = files.get(from);
      if (from.endsWith('.json')!==to.endsWith('.json')) return null;
      remove(from);
      write(to,text);
      return null;
    }],
    [10,()=>{ // An editor that saves through a temporary file.
      const name = local(), text = source(name);
      const temp = at('src/.save'+count++);
      fs.mkdirSync(at('src'),{recursive:true});
      fs.writeFileSync(temp,text);
      fs.renameSync(temp,at(name));
      files.set(name,text);
      return null;
    }],
    [12,()=>inPlace('node_modules/'+pick(packages)+'/package.json',manifest())],
    [5,()=>{ const name = vendor(); return name ? inPlace(name,source(name)) : null; }],
    [4,()=>{ const name = vendor(); if (name) remove(name); return null; }],
    [4,()=>{
      const name = 'node_modules/'+pick(packages)+'/'+pick(['index.js','sub.js','lib/x.js','lib/index.js','index.ios.js']);
      return inPlace(name,source(name));
    }],
    [4,()=>{ const [name,text] = pick(history); return inPlace(name,text); }],
  ];
  const undo = name=>{
    const versions = history.filter(entry=>entry[0]===name);
    return inPlace(name,versions.at(-2)?.[1] ?? versions[0][1]);
  };
  const total = actions.reduce((sum,[weight])=>sum+weight,0);

  for (const name of packages) {
    write(`node_modules/${name}/package.json`,'{}');
    for (const file of ['index.js','sub.js','lib/x.js']) write(`node_modules/${name}/${file}`,'export const n0=100;\n');
  }
  for (const name of names) write('src/'+name+'.js','export const n0=100;\n');
  write('package.json','{}');
  write('index.js','import a from "./src/a"; globalThis.r=[a,require("./src/b"),require("p")];\n');

  let single;
  return {files,batch() {
    // Going back and forth between two versions of one file has its own path.
    if (single && files.has(single) && chance(40)) return new Set([at(undo(single))]);
    const saved = new Set();
    let complete = true;
    single = null;
    for (let i=chance(50) ? 1 : 2+below(2);i>0;i--) {
      let roll = below(total);
      const [,action] = actions.find(([weight])=>{ roll -= weight; return roll<0; });
      const name = action();
      if (!name) { complete = false; continue; }
      single = name;
      saved.add(at(name));
    }
    if (!complete || saved.size!==1) single = null;
    return complete ? saved : null;
  }};
}

async function outcome(build) {
  try {
    const {code,map,timings} = await build();
    return {code:Buffer.from(code).toString(),map:map?.toString(),fast:!!(timings.incremental || timings.replay)};
  }
  catch (error) { return {error:error.message}; }
}

// The first lines that differ.
function excerpt({code,map,error},other) {
  if (error) return error;
  if (code===other.code) return 'map '+map?.slice(0,2000);
  const lines = code.split('\n'), others = (other.code ?? '').split('\n');
  const at = lines.findIndex((line,i)=>line!==others[i]);
  return lines.slice(at,at+3).join('\n').slice(0,600);
}

for (let seed=first;seed<first+seeds;seed++) test('edits agree with a build from nothing, seed '+seed,{timeout:120000},async t=>{
  const random = randomizer(seed);
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-fuzz-')));
  const root = path.join(base,'app');
  fs.mkdirSync(root);
  const {files,batch} = editor(root,random);
  const dev = random.chance(30);
  const options = {root,entry:'index.js',dev,sourceMap:random.chance(50) ? 'out.map' : undefined,minify:!dev && random.chance(50),workers:1+random.below(2),
    platform:random.pick(['ios','android']),cacheDir:path.join(base,'cache')};
  // The dev server keeps one bundler. Only release builds relink edits.
  const session = {...options,cacheDir:path.join(base,'watch')};
  const watch = dev ? (build=>({build:()=>build(session),close() {}}))(createBundler(root)) :
    incremental(session,{reuseOutput:true});
  t.after(async()=>{ await watch.close(); fs.rmSync(base,{recursive:true,force:true}); });
  await outcome(()=>watch.build());
  const counts = {built:0,failed:0,incremental:0,replayed:0};
  for (let step=0;step<steps;step++) {
    const saved = batch();
    // The watch command waits this long before it builds.
    await new Promise(resolve=>setTimeout(resolve,3));
    const expected = await outcome(()=>bundle({...options,cacheDir:false}));
    const actual = {watch:await outcome(()=>watch.build(saved && new Set(saved))),
      cached:await outcome(()=>createBundler(root)(options))};
    for (const [name,result] of Object.entries(actual)) {
      if (result.code===expected.code && result.map===expected.map) continue;
      assert.fail(`${name} differs at step ${step} after ${saved ? 'saving '+[...saved].join(', ') : 'a rename'}\n`+
        `expected ${excerpt(expected,result)}\nactual ${excerpt(result,expected)}\n`+
        [...files].map(([file,text])=>`--- ${file}\n${text}`).join('\n'));
    }
    counts[expected.code ? 'built' : 'failed']++;
    if (actual.watch.fast) counts.incremental++;
    if (actual.cached.fast) counts.replayed++;
  }
  t.diagnostic(JSON.stringify(counts));
});
