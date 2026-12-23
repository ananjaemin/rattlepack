'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {compile} = require('../transform/engine.cjs');
const {patch,inverseFor} = require('../hot/server.cjs');
const fs = require('node:fs');
const path = require('node:path');

function run(compiled, inputs) {
  const mod = {exports:{}};
  const ids = compiled.dependencies.map(d=>d.name);
  const ctx = {$RefreshReg$(){},$RefreshSig$:()=>x=>x,__d(factory) {
    factory({},id=>inputs[id],null,null,mod,mod.exports,ids);
  }};
  vm.runInNewContext(compiled.code,ctx);
  return mod.exports;
}

test('app transform executes TSX, preserves conditional exports and removes types', async () => {
  const source = `
    import type {Foo} from 'unused';
    import {value} from 'pkg';
    const local = require('./local');
    export function View() { return <Box count={value+local} /> }
    const Box: Foo = 'box';
    export const environment = process.env.NODE_ENV;
  `;
  for (const dev of [true,false]) {
    const result = await compile(source,'main.tsx',{dev,minify:!dev});
    const modes = Object.fromEntries(result.dependencies.map(d=>[d.name,d.data.isESMImport]));
    const runtime = dev ? 'react/jsx-dev-runtime' : 'react/jsx-runtime';
    assert.deepEqual(modes,{[runtime]:false,pkg:true,'./local':false});
    const exports = run(result,{[runtime]:{[dev?'jsxDEV':'jsx']:(type,props)=>[type,props.count]},
      pkg:{value:40},'./local':2});
    assert.deepEqual(exports.View(),['box',42]);
    assert.equal(exports.environment,dev?'development':'production');
    assert.ok(result.sourcemap.mappings);
  }
});

test('Flow, assets, vendor code and ambiguous edge kinds stay on Metro', async () => {
  for (const [src,file] of [['// @flow','view.js'],['','app.png'],['','node_modules/pkg/main.js'],
    ['import x from "x"; require("x")','view.js'],['import("x")','view.ts']])
    assert.equal(await compile(src,file),null);
});

test('batch updates are atomic and preserve the previous graph on changed edges',async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-update-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files = ['a.ts','b.ts'].map(file=>path.join(dir,file));
  const built = [0,1].map(id=>[id,'__d(f,'+id+',[]);']);
  const state = {files:new Map(files.map((file,i)=>[file,{slot:i,id:i,keys:[],body:'__d(f);'}])),
    refs:new Map([[0,[]],[1,[]]]),parents:new Map([[0,[1]],[1,[0]]]),
    sections:{modules:built},sheets:new Set(),revision:'base',platform:'android'};
  fs.writeFileSync(files[0],'module.exports = 42');
  fs.writeFileSync(files[1],'require("x")');
  assert.equal(await patch(state,files),null);
  fs.writeFileSync(files[1],'const x: =');
  await assert.rejects(patch(state,files));
  assert.equal(state.revision,'base');
  assert.deepEqual(state.sections.modules,[0,1].map(id=>[id,'__d(f,'+id+',[]);']));
  fs.writeFileSync(files[1],'module.exports = Platform.OS');
  const update = await patch(state,files);
  assert.deepEqual({...inverseFor([0],state.parents)},{0:[1],1:[0]});
  assert.equal(update.modules.length,2);
  assert.equal(run({dependencies:[],code:update.modules[0][1]},{}),42);
  assert.equal(run({dependencies:[],code:update.modules[1][1]},{}),'android');
  assert.notEqual(state.revision,'base');
});

test('refresh hooks carry signatures and patch builds omit maps without changing code',async()=>{
  const source = 'import {useState} from "react"; export function View(){const [n]=useState(0); return <Box n={n}/>;}';
  const initial = await compile(source,'View.tsx',{dev:true});
  const update = await compile(source,'View.tsx',{dev:true,sourcemap:false});
  assert.equal(update.sourcemap,undefined);
  assert.equal(update.code,initial.code);
  assert.match(update.code,/\$RefreshSig\$/);
  assert.match(update.code,/\$RefreshReg\$/);
  const release = await compile(source,'View.tsx',{minify:true});
  assert.doesNotMatch(release.code,/\$Refresh(Sig|Reg)\$/);
});

test('static module scan preserves re-exports, runtime bindings and type erasure',async()=>{
  const result = await compile('export * from "a"; export {b} from "b"; export type {T} from "types";','entry.ts');
  assert.deepEqual(result.dependencies.map(d=>[d.name,d.data.isESMImport]),[['a',true],['b',true]]);
  const result2 = await compile('const text = "require(42)"; module.exports = (require) => require("nested");','entry.js');
  assert.deepEqual(result2.dependencies,[]);
  assert.equal(await compile('export const x=import.meta.url','a.js'),null);
});
