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
