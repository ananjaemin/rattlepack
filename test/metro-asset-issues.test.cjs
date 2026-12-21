'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {EventEmitter} = require('node:events');
const {assetData,copyAssets} = require('../standalone/assets.cjs');
const {indexAssets} = require('../hot/assets.cjs');
const {listen} = require('../hot/transport.cjs');
const {start} = require('../hot/server.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-metro-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('Metro #1266: ampersand font names survive iOS copy and HTTP lookup',async t=>{
  const root = fixture(t);
  const name = 'LCDAT&TPhoneTimeDate.ttf';
  fs.writeFileSync(path.join(root,name),'font bytes');
  const asset = assetData(path.join(root,name),root,'ios');
  copyAssets([asset],'ios',root);
  assert.equal(fs.readFileSync(path.join(root,'assets',name),'utf8'),'font bytes');
  const index = indexAssets([asset]);
  const server = await listen({port:0,getAsset:route=>index.get(route.asset)});
  try {
    for (const file of [name,encodeURIComponent(name)]) {
      const response = await fetch('http://127.0.0.1:'+server.port+'/assets/'+file+'?platform=ios&hash='+asset.hash);
      assert.equal(await response.text(),'font bytes');
    }
  } finally { await server.close(); }
});

for (const failure of ['sync','async']) test('Metro #1405: '+failure+' EMFILE keeps HMR live and polls edits',async t=>{
  const root = fixture(t);
  const previous = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(root,'.cache');
  t.after(()=>{
    if (previous===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = previous;
  });
  const entry = path.join(root,'index.js');
  fs.writeFileSync(entry,'globalThis.marker = "before";');
  const watcher = new EventEmitter();
  watcher.close = ()=>{watcher.closed = true;};
  const error = Object.assign(Error('too many open files'),{code:'EMFILE'});
  t.mock.method(fs,'watch',()=>{
    if (failure==='sync') throw error;
    return watcher;
  });
  const polls = new Map();
  t.mock.method(fs,'watchFile',(file,opts,notify)=>polls.set(file,notify));
  t.mock.method(fs,'unwatchFile',(file,notify)=>{
    if (polls.get(file)===notify) polls.delete(file);
  });
  const server = await start({root,port:0,workers:1});
  const url = 'http://127.0.0.1:'+server.port+'/index.bundle?platform=ios';
  try {
    assert.match(await (await fetch(url)).text(),/before/);
    if (failure==='async') watcher.emit('error',error);
    assert.ok(polls.has(root));
    fs.writeFileSync(entry,'globalThis.marker = "after";');
    polls.get(entry)();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.match(await (await fetch(url)).text(),/after/);
  } finally { await server.close(); }
  assert.equal(polls.size,0);
});
