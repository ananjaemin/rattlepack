'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {bundle} = require('../bundle/index.cjs');
const {optionalRequests} = require('../standalone/optional.cjs');

function fixture(t,source) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-optional-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'package.json'),'{}');
  fs.writeFileSync(path.join(root,'index.js'),source);
  return {root,workers:1,cacheDir:path.join(root,'.cache')};
}

test('only synchronous try-block calls are optional',()=>{
  const result = optionalRequests(`
    try {
      require('missing');
      require('also-required');
      const get = () => require('deferred');
    } catch { require('fallback'); }
    finally { require('cleanup'); }
    require('also-required');
  `,'index.js');
  assert.deepEqual([...result],['missing']);
});

test('missing optional modules throw lazily and warm builds discover new dependencies',async t=>{
  const opts = fixture(t,`
    globalThis.load = () => {
      try { return require('addon'); }
      catch (e) { return e.code; }
    };
  `);
  async function load() {
    const ctx = {};
    vm.runInNewContext((await bundle(opts)).code,ctx);
    return ctx.load();
  }
  assert.equal(await load(),'MODULE_NOT_FOUND');
  assert.equal(await load(),'MODULE_NOT_FOUND');
  fs.mkdirSync(path.join(opts.root,'node_modules/addon'),{recursive:true});
  fs.writeFileSync(path.join(opts.root,'node_modules/addon/index.js'),'module.exports=42;');
  assert.equal(await load(),42);
});

test('try/finally optional polyfill fallback works in development and production',async t=>{
  const opts = fixture(t,`
    globalThis.getClock = () => {
      try { var now = require('fbjs/lib/performanceNow'); }
      finally { return now; }
    };
  `);
  for (const dev of [false,true]) {
    const ctx = {};
    vm.runInNewContext((await bundle({...opts,dev,minify:!dev})).code,ctx);
    assert.equal(ctx.getClock(),undefined);
  }
});

test('an unguarded use of the same request still fails the build',async t=>{
  const opts = fixture(t,"try {require('missing')} catch {} globalThis.value=require('missing');");
  await assert.rejects(bundle(opts),/Cannot resolve "missing"/);
});
