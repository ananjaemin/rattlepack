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

test('compact slots preserve live exports, Unicode, repeated imports and indexed maps',async t=>{
  const {opts,write} = fixture(t);
  write('lib.ios.ts','export let answer=41; export function inc(){answer++}');
  write('index.ts',[
    'import {answer,inc} from "./lib";',
    'globalThis.label="한글😃";',
    'inc();',
    'globalThis.answer=answer;',
  ].join('\n'));
  const result = await bundle({...opts,sourceMap:'app.map'});
  assert.ok(!result.code.includes('./lib'));
  assert.equal(execute(result.code),42);
  const {decode} = require('@jridgewell/sourcemap-codec');
  const {sections} = JSON.parse(result.map);
  assert.equal(sections.length,2);
  for (const {offset,map} of sections) {
    const code = result.code.split('\n')[offset.line];
    assert.ok(code.startsWith('__p('));
    const entries = decode(map.mappings).flat().filter(segment=>segment.length>=4);
    assert.ok(entries.length);
    assert.ok(entries.every(([column,,line])=>column<=code.length &&
      line<map.sourcesContent[0].split('\n').length));
    if (map.sources[0]==='index.ts') assert.ok(entries.some(segment=>segment[2]===3));
  }
});

test('compact JSON preserves negative zero, escaped strings and own __proto__ properties',async t=>{
  const {opts,write} = fixture(t);
  write('index.ts',`const a=require('./a.json'), b=require('./b.json');
    globalThis.answer=Object.is(a.n,-0) && a.label==='a   b' &&
    Object.prototype.hasOwnProperty.call(b,'__proto__') && b.__proto__.answer;`);
  write('a.json','{ "n": -0, "label": "a   b" }');
  write('b.json','{"__proto__":{"answer":42}}');
  assert.equal(execute((await bundle(opts)).code),42);
});

test('production compaction falls back for local require bindings and indirect uses',()=>{
  const {compact} = require('../standalone/compact.cjs');
  const deps = [{name:'./a'}];
  for (const code of ['function f(require){return require("./a")}', 'const f=require;f("./a")',
    'require(name)', 'eval("require")','const __rpDefine=1']) assert.equal(compact(code,deps),null);
  const result = compact('exports.label="한😃";exports.x=require("./a")+require("./a")',deps);
  assert.ok(!result.code.includes('./a'));
  let label;
  vm.runInNewContext(result.code,{__p(factory) {
    const exports = {};
    factory(slot=>slot===0?21:0,{},exports);
    assert.equal(exports.x,42);
    label = exports.label;
  }});
  assert.equal(label,'한😃');
});

test('nested Object implementations keep their own property descriptor calls',()=>{
  const {compact} = require('../standalone/compact.cjs');
  const result = compact('exports.f=function(Object){return Object.defineProperty(exports,"__esModule",{value:!0})}',[]);
  const exports = {};
  vm.runInNewContext(result.code,{__p:factory=>factory(null,{},exports)});
  assert.equal(exports.f({defineProperty:()=>42}),42);
});

test('default-export shortcut preserves the full AST compactor output',()=>{
  const {compactDefault}=require('../standalone/simple.cjs');
  const {compact}=require('../standalone/compact.cjs');
  const {wrap,importModes}=require('../transform/engine.cjs');
  const {transformVendor}=require('../standalone/vendor.cjs');
  const file='/node_modules/fixture/main.js';
  for (const source of [
    'function add(a,b){return a+b} export default add;',
    "import a from './a.js';import b from './b.js';export default function sum(x){return a(x)+b(x)}",
  ]) {
    const modes=importModes(source,file);
    const {code}=transformVendor(source,file,{minify:true,dev:false,sourcemap:false});
    const fast=compactDefault(code,modes);
    assert.ok(fast);
    assert.deepEqual(fast,wrap(code,modes,undefined,false,compact));
    for (const tail of [';eval("x")',';require(x)',';globalThis.x="require()"',';Object.freeze(exports)']) {
      assert.equal(compactDefault(code+tail,modes),null);
    }
  }
});
