'use strict';
const {after,test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {bundle} = require('../bundle/index.cjs');
const {extract} = require('../graph/extract.cjs');

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'calls-')));
after(()=>fs.rmSync(base,{recursive:true,force:true}));

let projects = 0;
async function build(files,dev) {
  const root = path.join(base,'p'+projects++);
  for (const [file,data] of Object.entries({'package.json':'{}','a.js':'module.exports=42',...files})) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),data);
  }
  const entry = files['index.ts'] ? 'index.ts' : 'index.js';
  const {code} = await bundle({root,entry,cacheDir:false,workers:1,dev,minify:!dev});
  const ctx = {};
  vm.runInNewContext(code,ctx);
  await ctx.done;
  return ctx.answer;
}

for (const dev of [true,false]) {
  test(`calls that pick a module at runtime fail the build with dev ${dev}`,async()=>{
    for (const [source,message] of [
      ['globalThis.f=()=>\n  require(globalThis.name);',/index\.js:2:3 require\(\) needs one path/],
      ['globalThis.f=()=>require();',/index\.js:1:18 require\(\) needs one path/],
      ['globalThis.f=()=>import(globalThis.name);',/index\.js:1:18 import\(\) needs one path/],
      ['globalThis.f=()=>require.context("./");',/index\.js:1:18 require\.context is not supported/],
    ]) await assert.rejects(build({'index.js':source},dev),message);
    await assert.rejects(build({'index.ts':'const f = (name: string) => require(name);\nglobalThis.f = f;'},dev),
      /index\.ts:1:29 require\(\) needs one path/);
  });

  test(`constant paths and unrelated calls still build with dev ${dev}`,async()=>{
    assert.equal(await build({'index.js':'globalThis.answer=require("./"+"a");'},dev),42);
    assert.equal(await build({'index.js':'globalThis.done=import("./"+"a").then(m=>{globalThis.answer=m.default});'},dev),42);
    assert.equal(await build({'index.js':'globalThis.answer=(function(require){return require(globalThis.name)})(()=>1);'},dev),1);
    assert.equal(await build({'index.js':'globalThis.answer=typeof require.context;'},dev),'undefined');
  });

  test(`packages may contain require calls that never run with dev ${dev}`,async()=>{
    const app = {'index.js':'globalThis.answer=require("lib").value;'};
    assert.equal(await build({...app,
      'node_modules/lib/index.js':'exports.value=1;exports.f=n=>require(n);exports.g=()=>require.context("./");'},dev),1);
    await assert.rejects(build({...app,'node_modules/lib/index.js':'exports.value=1;exports.f=n=>import(n);'},dev),
      /lib\/index\.js:1:30 import\(\) needs one path/);
  });
}

test('a release build ignores calls in branches it removes',async()=>{
  const files = {'index.js':'if(process.env.NODE_ENV==="test")require(globalThis.name);globalThis.answer=1;'};
  assert.equal(await build(files,false),1);
  await assert.rejects(build(files,true),/index\.js:1:34 require\(\)/);
});

test('extract reports unshadowed calls without a known path',()=>{
  const calls = [];
  extract('require(a);\nfunction f(require){require(b)}\nrequire.resolveWeak("./c");require("./"+"d");','index.js',calls);
  assert.deepEqual(calls.map(({kind,line,column})=>[kind,line,column]),
    [['require()',1,0],['require.resolveWeak',3,0]]);
});
