'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {bundle} = require('../bundle/index.cjs');

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-app-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  function put(file,data) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),data);
  }
  put('package.json','{}');
  return {root,put,options:{root,cacheDir:false,workers:1}};
}

test('nested imports respect package-local native and browser file redirects',async t=>{
  const {options,put} = project(t);
  put('index.js','globalThis.answer=require("pkg")');
  put('node_modules/pkg/package.json',JSON.stringify({
    'react-native':{'./lib/id.js':'./lib/mobile.js'},
    browser:{'./lib/id.js':'./lib/web.js','./lib/node/index.js':'./lib/web.js'},
  }));
  put('node_modules/pkg/index.js','module.exports=require("./lib/use")');
  put('node_modules/pkg/lib/use.js','module.exports=require("./id.js")+require("./node/")');
  put('node_modules/pkg/lib/node/index.js','require("os")');
  put('node_modules/pkg/lib/id.js','require("os")');
  put('node_modules/pkg/lib/mobile.js','module.exports=40');
  put('node_modules/pkg/lib/web.js','module.exports=2');
  const ctx = {};
  vm.runInNewContext((await bundle(options)).code,ctx);
  assert.equal(ctx.answer,42);
});

test('app Babel mode honors plugin output, hashed worklets and polyfill order',async t=>{
  const {options,put} = project(t);
  put('node_modules/@babel/core/index.js',`
    exports.parseSync=()=>({program:{body:[]}});
    exports.transformFromAstSync=(ast,source,config)=>({code:source.replace('TARGET',JSON.stringify(config.caller.platform))});
  `);
  put('node_modules/react-native-worklets/package.json','{"main":"src/index.ts"}');
  put('node_modules/react-native-worklets/src/index.ts','exports.one=1;exports.id=require.resolveWeak("react-native-worklets")');
  put('node_modules/react-native-worklets/bundleMode/polyfills/prepareBundleMode.js','globalThis.order=["prepare"]');
  put('node_modules/react-native-worklets/.worklets/10372808092507.js','module.exports=41');
  put('poly.js','globalThis.order.push("extra")');
  put('index.js',`globalThis.order.push(TARGET);globalThis.answer=require('react-native-worklets').one+require('react-native-worklets/.worklets/10372808092507.js')`);
  const result = await bundle({...options,worklets:true,polyfills:['./poly.js']});
  const ctx = {};
  vm.runInNewContext(result.code,ctx);
  assert.equal(ctx.answer,42);
  assert.equal(ctx.__r(-2).id,-2);
  assert.equal(ctx.__r(10372808092507),41);
  assert.deepEqual([...ctx.order],['prepare','extra','ios']);
});
