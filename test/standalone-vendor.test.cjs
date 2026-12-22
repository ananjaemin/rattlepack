'use strict';
const {test} = require('node:test');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {transformVendor} = require('../standalone/vendor.cjs');

test('Flow component syntax, enum initialization and conditional imports survive lowering',()=>{
  const source = `// @flow
    export enum Mode { Light = 1, Dark = 2 }
    export component Badge(text: string) {return <Box title={text} />;}
    export const kind = __DEV__ ? 'dev' : 'release';`;
  for (const dev of [true,false]) {
    const {code,sourcemap} = transformVendor(source,'Badge.js',{dev,minify:!dev,sourcemap:true});
    const exports = {};
    const require = name=>name==='flow-enums-runtime'?value=>value:{jsx:(type,props)=>props.title};
    vm.runInNewContext(code,{exports,require,Box:'Box'});
    assert.equal(exports.Mode.Dark,2);
    assert.equal(exports.kind,dev?'dev':'release');
    assert.equal(exports.Badge({text:'test'}),'test');
    assert.ok(sourcemap.mappings);
  }
});

test('Flow fallback handles literal greater-than signs in JSX text',()=>{
  const {code} = transformVendor('export component Hint(){return <Box>api level >= 26</Box>}',
    'Hint.js',{dev:false,minify:true});
  const exports = {};
  vm.runInNewContext(code,{exports,require:()=>({jsx:(_,props)=>props.children}),Box:'Box'});
  assert.equal(exports.Hint(),'api level >= 26');
});

test('unused imports load their modules unless Flow marks them as types',()=>{
  const {compact} = require('../standalone/compact.cjs');
  const {compactDefault} = require('../standalone/simple.cjs');
  const {wrap,importModes} = require('../transform/engine.cjs');
  const {extract} = require('../graph/extract.cjs');
  const head = `import fallback from 'fallback';import {named} from 'named';import * as space from 'space';
import 'effect';import {used} from 'used';\n`;
  const types = `import {type A} from 'type-a';import type {B} from 'type-b';import typeof C from 'type-c';
import {typeof D, type E as F} from 'type-d';import {type G, value} from 'mixed';\n`;
  const loaded = ['fallback','named','space','effect','used'];
  const run = (source,file,options,want)=>{
    const {code} = transformVendor(source,file,{sourcemap:false,...options});
    const plain = [], packed = [];
    vm.runInNewContext(code,{exports:{},require:name=>(plain.push(name),{used:1})});
    assert.deepEqual(plain.filter(name=>!name.startsWith('@swc/')),want,file+JSON.stringify(options));
    if (options.dev || !options.minify) return;
    const result = wrap(code,new Map(extract(source,file).map(edge=>[edge.request,edge.mode])),undefined,false,compact);
    vm.runInNewContext(result.code,{__p:factory=>factory(slot=>{
      packed.push(result.dependencies[slot].name);return {used:1};
    },{},{},()=>{})});
    assert.deepEqual(packed.filter(name=>!name.startsWith('@swc/')),want,'compact '+file);
  };
  for (const options of [{dev:true,minify:false},{dev:false,minify:false},{dev:false,minify:true}]) {
    run('/* 한😃 */'+types+head+'used;','plain.js',options,['mixed',...loaded]);
    // Component syntax goes through the Hermes parser instead of SWC.
    run(types+head+'used;component Empty(){return null}','component.js',options,['mixed',...loaded]);
    // TypeScript drops every import without a value use.
    run(head+'used;','plain.ts',options,['effect','used']);
  }
  const source = "import a from 'a';import b from 'b';import c from 'c';export default ()=>a(b);";
  const {code} = transformVendor(source,'main.js',{dev:false,minify:true,sourcemap:false});
  const modes = importModes(source,'main.js');
  for (const result of [compactDefault(code,modes),wrap(code,modes,undefined,false,compact)].filter(Boolean)) {
    const seen = [];
    vm.runInNewContext(result.code,{__p:factory=>factory(slot=>{seen.push(result.dependencies[slot].name);},{},{},()=>{})});
    assert.deepEqual(seen.filter(name=>!name.startsWith('@swc/')),['a','b','c']);
  }
});
