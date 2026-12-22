'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {EventEmitter} = require('node:events');

test('hot server reattaches replaced files and releases obsolete watches across platforms', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-watch-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'node_modules','metro'),{recursive:true});
  fs.writeFileSync(path.join(root,'node_modules','metro','index.js'),
    'exports.loadConfig=({cwd})=>({projectRoot:cwd,watchFolders:[]})');
  const old = path.join(root,'old.js');
  const next = path.join(root,'new.js');
  let file = old;
  const adapter = require('../bundle/index.cjs');
  t.mock.method(adapter,'createBundler',()=>async ({capture})=>{
    const mod = {path:file,dependencies:new Map(),output:[{data:{rattle:true,code:'body'}}]};
    capture({sections:{modules:[[0,'code']]},graph:{dependencies:new Map([[file,mod]])},
      opts:{createModuleId:()=>0},main:file,refs:new Map([[0,[]]])});
    return {code:'bootstrap'};
  });
  const {start} = require('../hot/server.cjs');
  const direct = [], polled = new Set();
  t.mock.method(fs,'watch',(name,opts,cb)=>{
    const watcher = new EventEmitter();
    watcher.on('change',cb ?? opts);
    watcher.close = ()=>{watcher.closed = true;};
    if (!cb) direct.push(watcher);
    return watcher;
  });
  t.mock.method(fs,'watchFile',name=>polled.add(name));
  t.mock.method(fs,'unwatchFile',name=>polled.delete(name));

  const server = await start({root,port:0});
  try {
    for (const platform of ['ios','android']) {
      const response = await fetch('http://127.0.0.1:'+server.port+'/index.bundle?platform='+platform);
      assert.equal(response.status,200);
      await response.text();
    }
    assert.equal(direct.length,1);
    file = next;
    fs.writeFileSync(next,'');
    await server.change([next]);
    assert.ok(direct[0].closed);
    assert.deepEqual([...polled],[next]);
    direct[1].emit('change','rename');
    assert.equal(direct.length,3);
    direct[1].emit('error',Error('Delayed error from retired watch'));
    assert.ok(!direct[2].closed);
  } finally {
    await server.close();
  }
  direct[2].emit('change','rename');
  assert.equal(direct.length,3);
  assert.ok(direct.every(w=>w.closed));
  assert.equal(polled.size,0);
});
