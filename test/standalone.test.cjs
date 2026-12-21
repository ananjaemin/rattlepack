'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {bundle,createBundler} = require('../bundle/index.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-independent-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write = (name,text)=>fs.writeFileSync(path.join(root,name),text);
  write('package.json','{"private":true}');
  write('metro.config.js','throw Error("Unexpected Metro config load")');
  write('index.ts','import {answer} from "./lib"; globalThis.answer=answer;');
  write('lib.ts','export const answer:number=40;');
  write('lib.ios.ts','export const answer:number=42;');
  return {root,write,opts:{root,entry:'index.ts',cacheDir:path.join(root,'.cache'),workers:2}};
}

function execute(code) {
  const ctx = vm.createContext({});
  vm.runInContext(code,ctx);
  return ctx.answer;
}

test('default build and disk replay work in a project without Metro',async t=>{
  const {opts,write} = fixture(t);
  const first = await bundle(opts);
  assert.equal(execute(first.code),42);
  assert.equal(first.engine,'standalone');
  assert.equal(first.transformed,2);
  const warm = await bundle(opts);
  assert.equal(warm.transformed,0);
  assert.equal(warm.hits,2);
  assert.equal(warm.code,first.code);
  write('lib.ios.ts','export const answer:number=43;');
  const next = await bundle(opts);
  assert.equal(next.transformed,1);
  assert.equal(execute(next.code),43);
  const other = await bundle({...opts,platform:'android'});
  assert.equal(execute(other.code),40);
  write('lib.android.ts','export const answer:number=45;');
  assert.equal(execute((await bundle({...opts,platform:'android'})).code),45);
});

test('invalid disk state and failed edits cannot poison a successful build',async t=>{
  const {opts,write} = fixture(t);
  await bundle(opts);
  fs.writeFileSync(path.join(opts.cacheDir,fs.readdirSync(opts.cacheDir)[0]),'broken');
  assert.equal((await bundle(opts)).transformed,2);
  write('lib.ios.ts','export const answer: =');
  await assert.rejects(bundle(opts));
  write('lib.ios.ts','export const answer:number=42;');
  assert.equal((await bundle(opts)).transformed,0);
});

test('indexed maps retain original TypeScript, module offsets and source-only edits',async t=>{
  const {root,opts,write} = fixture(t);
  const build = createBundler(root);
  const options = {...opts,minify:false,sourceMap:'app.js.map'};
  const initial = await build(options);
  const {sections} = JSON.parse(initial.map);
  assert.equal(sections.length,2);
  for (const {offset,map} of sections) {
    assert.ok(map.mappings && initial.code.split('\n')[offset.line]);
    assert.equal(map.sourcesContent[0],fs.readFileSync(path.join(root,map.sources[0]),'utf8'));
  }
  write('lib.ios.ts','// changed\nexport const answer:number=42;');
  const next = await build(options);
  assert.notEqual(next.map,initial.map);
  assert.equal(execute(next.code),42);
});
