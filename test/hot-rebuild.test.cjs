'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {once} = require('node:events');
const {WebSocket} = require('ws');

test('hot server reloads only when a rebuild changes more than app code', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-rebuild-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write = (name,text='') => {
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
    return file;
  };
  const app = write('app.js','one'), data = write('data.json','{}');
  let builds = 0, codes = ['app 1','data 1'];
  const files = [app,data,path.join(root,'added.js')];
  const adapter = require('../bundle/index.cjs');
  t.mock.method(adapter,'createBundler',()=>async ({capture})=>{
    builds++;
    const mods = files.slice(0,codes.length).map((file,i)=>({path:file,dependencies:new Map(),
      output:[{data:i ? {} : {rattle:true,code:codes[0]}}]}));
    capture({sections:{pre:'',post:'',modules:codes.map((code,i)=>[i,code])},
      graph:{dependencies:new Map(mods.map(mod=>[mod.path,mod]))},
      opts:{createModuleId:file=>files.indexOf(file)},main:app,refs:new Map([[0,[1]],[1,[]],[2,[]]])});
    return {code:'bootstrap'};
  });
  delete require.cache[require.resolve('../hot/server.cjs')];
  const {start} = require('../hot/server.cjs');
  const server = await start({root,port:0,watch:false});
  t.after(()=>server.close());
  const host = '127.0.0.1:'+server.port;
  const code = await (await fetch('http://'+host+'/index.bundle?platform=ios')).text();
  const revision = code.match(/"revision":"([^"]+)"/)[1];
  const socket = new WebSocket('ws://'+host+'/rattle-hot?platform=ios&entry=index.js&revision='+revision);
  const messages = [];
  socket.on('message',data=>messages.push(JSON.parse(data)));
  await once(socket,'open');
  const change = async file => {
    messages.length = 0;
    await server.change([file]);
    await new Promise(resolve=>setTimeout(resolve,50));
    return messages.map(message=>message.type);
  };

  // Gone before the server looked, or written by a native build.
  assert.deepEqual(await change(path.join(root,'sedA1b2C3')),[]);
  assert.deepEqual(await change(write('ios/build/info.json')),[]);
  assert.deepEqual(await change(write('android/app/build/index.js')),[]);
  assert.equal(builds,1);
  // Could change what an import resolves to, but did not.
  assert.deepEqual(await change(write('README.md')),[]);
  assert.equal(builds,2);
  // The client keeps its revision, so the next update still applies to it.
  codes = ['app 2','data 1'];
  assert.deepEqual(await change(write('app.ios.js')),['update']);
  assert.equal(messages[0].baseRevision,revision);
  assert.deepEqual(messages[0].modules,[[0,'app 2']]);
  codes = ['app 2','data 2'];
  assert.deepEqual(await change(data),['reload']);
  // An import that the app does not have yet comes along with the edit.
  codes = ['app 3','data 2','added'];
  assert.deepEqual(await change(write('other.js')),['update']);
  assert.deepEqual(messages[0].added,[[2,'added']]);
  assert.deepEqual(messages[0].modules,[[0,'app 3']]);
  codes = ['app 2','data 2'];
  assert.deepEqual(await change(write('other.js','2')),['update']);
  assert.deepEqual(messages[0].added,[]);
  // The app still has the module that it no longer imports.
  codes = ['app 3','data 2','changed'];
  assert.deepEqual(await change(write('other.js','3')),['reload']);
});

test('hot server reports a failed save once, with its location', async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-failed-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const app = path.join(root,'app.ts');
  fs.writeFileSync(app,'export const a = 1;');
  const adapter = require('../bundle/index.cjs');
  t.mock.method(adapter,'createBundler',()=>async ({capture})=>{
    const mod = {path:app,dependencies:new Map(),output:[{data:{rattle:true,code:''}}]};
    capture({sections:{pre:'',post:'',modules:[[0,'']]},graph:{dependencies:new Map([[app,mod]])},
      opts:{createModuleId:()=>0},main:app,refs:new Map([[0,[]]])});
    return {code:'bootstrap'};
  });
  const printed = [];
  t.mock.method(console,'error',text=>printed.push(text));
  delete require.cache[require.resolve('../hot/server.cjs')];
  const server = await require('../hot/server.cjs').start({root,port:0,watch:false});
  t.after(()=>server.close());
  await (await fetch('http://127.0.0.1:'+server.port+'/index.bundle?platform=ios')).text();
  const broken = 'export const a = 1;\nconst b = ((;\n';
  fs.writeFileSync(app,broken);
  await server.change([app]);
  await server.change([app]);
  assert.equal(printed.length,1);
  assert.ok(printed[0].startsWith('[Rattlepack] '+app+':2:13 '),printed[0]);
  assert.match(printed[0],/const b = \(\(;/);
  fs.writeFileSync(app,'export const a = 2;');
  await server.change([app]);
  fs.writeFileSync(app,broken);
  await server.change([app]);
  assert.equal(printed.length,2);
  // The read gets the size of the old file and the text of the new one.
  const read = fs.promises.readFile;
  const cut = t.mock.method(fs.promises,'readFile',async (...args)=>{
    if (cut.mock.callCount()) return read(...args);
    fs.writeFileSync(app,'/** Saved. */ export const a = 3;');
    return '/** Sa';
  });
  await server.change([app]);
  assert.equal(cut.mock.callCount(),2);
  assert.equal(printed.length,2);
});
