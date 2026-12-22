'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {prelude} = require('../standalone/runtime.cjs');
const {missingModule} = require('../standalone/optional.cjs');
const {runtimeSource} = require('../hot/runtime.cjs');

function runtime(source,dev = true,globals = {}) {
  const ctx = vm.createContext(globals);
  vm.runInContext(prelude(dev)+(dev ? runtimeSource() : '')+source,ctx);
  return ctx;
}

test('standalone production bootstrap, lazy cyclic exports and import interop',()=>{
  const ctx = runtime(`
    __d((g,r,d,a,m,e,deps)=>{
      g.calls = (g.calls||0)+1;
      e.partial=42;
      e.result=r(deps[0]);
    },1,[2]);
    __d((g,r,d,a,m)=>{m.exports=r(1).partial},2,[]);
    __d((g,r,d,a,m)=>{m.exports={__esModule:true,default:d(2)+1}},3,[]);
    __d((g,r,d,a,m)=>{m.exports=d(3)+a(2).default},4,[]);
  `,false);
  assert.equal(ctx.process.env.NODE_ENV,'production');
  assert.equal(vm.runInContext('global===globalThis',ctx),true);
  assert.equal(ctx.__DEV__,false);
  assert.equal(ctx.__accept,undefined);
  assert.equal(ctx.calls,undefined);
  assert.equal(ctx.__r(1).result,42);
  assert.equal(ctx.__r(4),85);
  assert.equal(ctx.calls,1);
  assert.throws(()=>ctx.__r(404),/Unknown module/);
  assert.throws(()=>ctx.__d(()=>{},4),/Duplicate module/);
});

test('failed modules keep their error, restore refresh hooks and need a reload',()=>{
  const ctx = runtime(`__d((g,r,d,a,m)=>{if(!g.ok)throw Error('first');m.exports=8},1,[])`);
  const before = ctx.$RefreshReg$;
  assert.throws(()=>ctx.__r(1),/first/);
  assert.equal(ctx.$RefreshReg$,before);
  ctx.ok = true;
  assert.throws(()=>ctx.__r(1),/first/);
  assert.equal(ctx.__rattleApply({modules:[[1,'__d((g,r,d,a,m)=>{m.exports=8},1,[])']],inverseDependencies:{1:[]}}),false);
});

test('an error that leaves the outermost module is reported as Metro reports it',()=>{
  for (const dev of [true,false]) {
    const reported = [];
    const ctx = runtime(`
      __d(()=>{throw Error('broken')},1,[]);
      __d((g,r,d,a,m)=>{try{r(1)}catch(error){m.exports=error.message}},2,[1]);
      __d((g,r)=>{r(1)},3,[1]);
      __d((g,r,d,a,m)=>{m.exports=()=>r(1)},4,[1]);
      ${missingModule('absent').output.code.replace(/\);$/,',5,[]);')}
      __d((g,r)=>{r(5)},6,[5]);
    `,dev,{ErrorUtils:{reportFatalError:error=>reported.push(error.message)}});
    assert.equal(ctx.__r(2),'broken');
    assert.deepEqual(reported,[]);
    assert.equal(ctx.__r(3),undefined);
    assert.equal(ctx.__r(4)(),undefined);
    assert.deepEqual(reported,['broken','broken']);
    // An optional package is caught where it is required, also later on.
    assert.throws(()=>ctx.__r(5),{code:'MODULE_NOT_FOUND'});
    assert.equal(ctx.__r(6),undefined);
    assert.deepEqual(reported.slice(2),["Cannot find module 'absent'"]);
  }
});

test('hot updates reexecute accepting parent, transfer dispose data and keep unused modules lazy',()=>{
  const ctx = runtime(`
    __d((g,r,d,a,m)=>{m.exports=1;m.hot.dispose(data=>data.count=7)},1,[]);
    __d((g,r,d,a,m)=>{m.exports=r(1)*2;m.hot.accept(()=>g.accepted=true)},2,[1]);
    __d(()=>{},3,[]);
    __d(()=>{},4,[]);
  `);
  assert.equal(ctx.process.env.NODE_ENV,'development');
  assert.equal(ctx.__r(2),2);
  const apply = (id,code,inverseDependencies)=>ctx.__rattleApply({modules:[[id,code]],inverseDependencies});
  assert.ok(apply(1,'__d((g,r,d,a,m)=>{m.exports=m.hot.data.count},1,[])',{1:[2],2:[]}));
  assert.equal(ctx.__r(2),14);
  assert.equal(ctx.accepted,true);
  assert.ok(apply(3,'__d(g=>{g.ran=true},3,[])',{3:[]}));
  assert.equal(ctx.ran,undefined);
  ctx.__r(3);
  assert.equal(ctx.ran,true);
  ctx.__r(4);
  assert.equal(apply(4,'__d(()=>{},4,[])',{4:[]}),false);
});

test('refresh recognizes named exports, leaves lazy getters alone and rejects shape changes',()=>{
  const families = new Map();
  let refreshed = 0, flush;
  const ctx = runtime(`
    __d((g,r,d,a,m)=>{m.exports={View:function View(){return 1}}},1,[]);
    __d((g,r,d,a,m)=>{m.exports={get View(){throw Error('eager getter')}}},2,[]);
  `,true,{setTimeout:fn=>{flush=fn;},__ReactRefresh:{
    isLikelyComponentType:x=>typeof x==='function' && /^[A-Z]/.test(x.name),
    createSignatureFunctionForTransform:()=>x=>x,
    register:(value,key)=>families.set(key,value),
    performReactRefresh:()=>{refreshed++;},
  }});
  assert.equal(ctx.__r(1).View(),1);
  ctx.__r(2);
  const apply = body=>ctx.__rattleApply({modules:[[1,'__d((g,r,d,a,m)=>{m.exports='+body+'},1,[])']],inverseDependencies:{1:[]}});
  assert.equal(apply('{View:function View(){return 2}}'),true);
  assert.equal(families.get('rp:1:View')(),2);
  flush();
  assert.equal(refreshed,1);
  assert.equal(apply('{other:1}'),false);
});
