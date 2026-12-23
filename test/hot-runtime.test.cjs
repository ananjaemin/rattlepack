'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {runtimeSource} = require('../hot/runtime.cjs');

const code = '__d(function(g,r,i,a,m){m.hot.accept();m.exports=42},7,[9],"App.js");';
const message = {revision:2, modules:[[7, code]], inverseDependencies:{7:[], 8:[7]}};

test('hot update keeps the global define function and forwards inverse edges', () => {
  const define = () => assert.fail('Unexpected global registration');
  const calls = [];
  const ctx = vm.createContext({__d:define, __accept:(...args) => calls.push(args)});
  vm.runInContext(runtimeSource(), ctx);
  assert.equal(ctx.__rattleApply(message), true);
  assert.equal(ctx.__d, define);
  assert.equal(calls.length, 1);
  const [id, factory, deps, inverse] = calls[0];
  assert.equal(id, 7);
  assert.equal(typeof factory, 'function');
  assert.deepEqual([...deps], [9]);
  assert.equal(inverse, message.inverseDependencies);
});

test('invalid batches request reload before calling any accept handler', () => {
  let calls = 0;
  const ctx = vm.createContext({__accept:() => calls++});
  vm.runInContext(runtimeSource(), ctx);
  for (const item of [[7,code], [8,code], [8,'__d('], [8,''], [8,code + code]]) {
    assert.equal(ctx.__rattleApply({...message, modules:[[7,code], item]}), false);
  }
  assert.equal(calls, 0);
  ctx.__accept = () => false;
  assert.equal(ctx.__rattleApply(message), false);
  delete ctx.__accept;
  assert.equal(ctx.__rattleApply(message), false);
});

// Set RATTLEPACK_RN_ROOT to exercise the installed app's real dev runtime.
const app = process.env.RATTLEPACK_RN_ROOT;
test('Metro 0.88 replaces accepted modules, runs dispose and refuses missing boundaries',
  {skip:!app}, () => {
    const runtime = require.resolve('metro-runtime/package.json', {paths:[app]});
    const source = require('node:fs').readFileSync(
      require('node:path').join(runtime, '../src/polyfills/require.js'), 'utf8');
    const ctx = vm.createContext({__DEV__:true, __METRO_GLOBAL_PREFIX__:''});
    ctx.global = ctx;
    vm.runInContext(source, ctx);
    vm.runInContext(runtimeSource(), ctx);
    vm.runInContext(`
      __d(function(g,r,i,a,m) {
        m.hot.accept();
        m.hot.dispose(function(){g.disposed = true});
        m.exports=1
      },7,[],"App.js");
      __d(function(){},8,[],"Root.js");
    `, ctx);
    assert.equal(ctx.__r(7), 1);
    assert.equal(ctx.__rattleApply(message), true);
    assert.equal(ctx.disposed, true);
    assert.equal(ctx.__r(7), 42);
    ctx.__r(8);
    assert.equal(ctx.__rattleApply({modules:[[8, '__d(function(){},8,[])']],
      inverseDependencies:{8:[]}}), false);

    // Real React Refresh family registration, with deterministic scheduling.
    const refreshPath = require.resolve('react-refresh/runtime', {paths:[app]});
    const refreshSource = require('node:fs').readFileSync(
      require('node:path').join(refreshPath, '../cjs/react-refresh-runtime.development.js'), 'utf8');
    const refresh = vm.runInContext(
      '(function(exports, process){' + refreshSource + '\nreturn exports;})({}, {env:{}})', ctx);
    let scheduled;
    ctx.setTimeout = fn => { scheduled = fn; return 1; };
    ctx.__ReactRefresh = refresh;
    const component = n => '__d(function(g,r,i,a,m){m.exports=function View(){return ' +
      n + '}},9,[],"View.js");';
    vm.runInContext(component(1), ctx);
    const family = refresh.getFamilyByType(ctx.__r(9));
    assert.ok(family);
    assert.equal(ctx.__rattleApply({modules:[[9,component(2)]], inverseDependencies:{9:[]}}), true);
    assert.equal(ctx.__r(9)(), 2);
    scheduled();
    assert.equal(family.current, ctx.__r(9));
  });

test('compiled TypeScript patch executes in the real Metro module registry',
  {skip:!app}, async t => {
    const fs = require('node:fs');
    const path = require('node:path');
    const {patch} = require('../hot/server.cjs');
    const {compile} = require('../transform/engine.cjs');
    const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-registry-'));
    t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
    const file = path.join(dir,'Counter.ts');
    const runtime = require.resolve('metro-runtime/package.json',{paths:[app]});
    const ctx = vm.createContext({__DEV__:true,__METRO_GLOBAL_PREFIX__:''});
    ctx.global = ctx;
    vm.runInContext(fs.readFileSync(path.join(runtime,'../src/polyfills/require.js'),'utf8'),ctx);
    vm.runInContext(runtimeSource(),ctx);
    const source = n => 'module.hot.accept(); export const count: number = ' + n;
    const first = await compile(source(1),file,{dev:true});
    const built = first.code.slice(0,-2)+',7,[],"Counter.ts");';
    vm.runInContext(built,ctx);
    assert.equal(ctx.__r(7).count,1);
    fs.writeFileSync(file,source(2));
    const update = await patch({files:new Map([[file,{slot:0,id:7,keys:[],body:first.code}]]),
      sheets:new Set(),parents:new Map(),refs:new Map([[7,[]]]),sections:{modules:[[7,built]]}},[file]);
    assert.ok(ctx.__rattleApply(update));
    assert.equal(ctx.__r(7).count,2);
  });

test('SWC hook signatures tell React Refresh when a component needs a remount',
  {skip:!app}, async()=>{
    const {compile} = require('../transform/engine.cjs');
    const refresh = require(require.resolve('react-refresh/runtime',{paths:[app]}));
    const ctx = vm.createContext({
      $RefreshReg$:(type,id)=>refresh.register(type,'hook-test:'+id),
      $RefreshSig$:refresh.createSignatureFunctionForTransform,
      __d(factory) {
        const mod = {exports:{}};
        factory({},()=>({useState:n=>[n]}),null,null,mod,mod.exports,[0]);
        ctx.view = mod.exports.Counter;
      },
    });
    async function install(body) {
      const {code} = await compile('import {useState} from "react"; export function Counter(){'+
        'const [n]=useState(1);'+body+'}', 'Counter.tsx',{dev:true,sourcemap:false});
      vm.runInContext(code,ctx);
    }
    await install('return n;');
    const family = refresh.getFamilyByType(ctx.view);
    assert.ok(family);
    assert.equal(ctx.view(),1);
    await install('return n+1;');
    assert.ok(refresh.performReactRefresh().updatedFamilies.has(family));
    assert.equal(ctx.view(),2);
    await install('const [x]=useState(2);return n+x;');
    assert.ok(refresh.performReactRefresh().staleFamilies.has(family));
  });
