'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {compact} = require('../standalone/compact.cjs');
const {prelude} = require('../standalone/runtime.cjs');

function register(ctx,id,body,deps=[]) {
  const output = compact(body,deps.map(name=>({name})));
  assert.ok(output?.compact);
  vm.runInContext(output.code.slice(0,-2)+','+id+','+JSON.stringify(deps.map(Number))+');',ctx);
  return output.code;
}

test('leading ESM marker is visible during cyclic loads, with unchanged property flags',()=>{
  const ctx = vm.createContext({});
  vm.runInContext(prelude(false),ctx);
  const code = register(ctx,0,'"use strict";Object.defineProperty(exports,"__esModule",{value:!0}),exports.seen=require("1")',['1']);
  assert.ok(!code.includes('__esModule'));
  register(ctx,1,'module.exports=require("0").__esModule',['0']);
  const result = ctx.__r(0);
  assert.equal(result.seen,true);
  assert.deepEqual(Object.getOwnPropertyDescriptor(result,'__esModule'),
    {value:true,enumerable:false,writable:false,configurable:false});
});

test('late markers stay after side effects and plain modules never get marked',()=>{
  const ctx = vm.createContext({});
  vm.runInContext(prelude(false),ctx);
  register(ctx,0,'"use strict";exports.seen=exports.__esModule;Object.defineProperty(exports,"__esModule",{value:!0});');
  register(ctx,1,'exports.value=42;');
  assert.equal(ctx.__r(0).seen,undefined);
  assert.equal(ctx.__r(0).__esModule,true);
  assert.ok(!('__esModule' in ctx.__r(1)));
});

test('shared interop call preserves getter order, receiver and dependency slots',()=>{
  const log = [];
  const ctx = vm.createContext({log});
  vm.runInContext(prelude(false),ctx);
  register(ctx,0,'const h=require("1");exports.result=h._(require("2"));',['1','2']);
  register(ctx,1,'module.exports={offset:2,get _(){log.push("getter");return function(n){log.push("call");return this.offset+n}}}');
  register(ctx,2,'log.push("load");module.exports=40');
  assert.equal(ctx.__r(0).result,42);
  assert.deepEqual(log,['getter','load','call']);
});
