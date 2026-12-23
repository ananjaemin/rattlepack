'use strict';
const {WebSocket} = require('ws');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const assert = require('node:assert/strict');
const {start} = require('../hot/server.cjs');

function wait(ws, match) {
  return new Promise((resolve,reject) => {
    const timeout = setTimeout(()=>finish(Error('Timeout waiting for hot message')),30000);
    function receive(data) {
      const msg = JSON.parse(data);
      if (msg.type === 'error') finish(Error(msg.message || msg.body.message));
      else if (match(msg)) finish(null,msg);
    }
    function finish(error,msg) {
      clearTimeout(timeout);
      ws.off('message',receive);
      if (error) reject(error);
      else resolve(msg);
    }
    ws.on('message',receive);
  });
}

async function metroServer(app,root) {
  const metro = app('metro');
  const config = await metro.loadConfig({cwd:root,maxWorkers:4});
  config.resolver.useWatchman = true;
  config.server.port = 0;
  config.reporter = {update(){}};
  let done;
  const closed = new Promise(resolve=>{done=resolve;});
  const {httpServer} = await metro.runServer(config,{host:'127.0.0.1',onClose:done});
  return {port:httpServer.address().port, async close(){
    httpServer.close();
    httpServer.closeAllConnections();
    await closed;
  }};
}

async function run(root,app,platform,original,reference) {
  const server = reference ? await metroServer(app,root) : await start({root,port:0});
  const host = '127.0.0.1:' + server.port;
  const url = 'http://' + host + '/index.bundle?platform='+platform+'&dev=true&minify=false';
  let ws;
  try {
    const before = performance.now();
    const response = await fetch(url);
    const code = await response.text();
    assert.ok(response.ok,code.slice(0,300));
    const initialMs = +(performance.now()-before).toFixed(3);
    let runtime;
    const revision = reference ? null : code.match(/"revision":"([a-f0-9-]+)"/)?.[1];
    if (!reference) {
      assert.ok(revision);
      runtime = require('../scripts/check-registration.cjs').checkRegistration(code,platform);
      const assets = [...code.matchAll(/registerAsset\((\{[^{}]+\})\)/g)]
        .map(match=>JSON.parse(match[1])).filter(asset=>asset.name==='react-dark');
      assert.ok(assets.length,'Missing template image');
      const {httpServerLocation,name,type,hash} = assets[0];
      const file = name+'.'+type;
      const asset = await fetch('http://'+host+httpServerLocation+'/'+file+'?platform='+platform+'&hash='+hash);
      assert.equal(asset.status,200);
      assert.deepEqual(Buffer.from(await asset.arrayBuffer()),
        fs.readFileSync(path.join(root,'node_modules/@react-native/new-app-screen/src/assets',file)));
    }
    ws = new WebSocket('ws://' + host + (reference ? '/hot' :
      '/rattle-hot?platform='+platform+'&entry=index.js&revision='+revision));
    await once(ws,'open');
    if (reference) {
      const registered = wait(ws,msg=>msg.type==='bundle-registered');
      ws.send(JSON.stringify({type:'register-entrypoints',entryPoints:[url]}));
      await registered;
    }
    const samples = [];
    for (let i=0; i<=10; i++) {
      const marker = 'RATTLE_EDIT_' + (reference?'metro':'rp') + '_' + i + '_END';
      const update = wait(ws,msg=>msg.type==='reload' ||
        (msg.type==='update' && JSON.stringify(msg).includes(marker)));
      const startTime = performance.now();
      fs.writeFileSync('App.tsx',original.replace('App.tsx"',marker+'"'));
      const msg = await update;
      const elapsed = performance.now()-startTime;
      assert.equal(msg.type,'update');
      if (!reference) { assert.equal(msg.modules.length,1); assert.ok(runtime.__rattleApply(msg)); }
      if (i) samples.push(+elapsed.toFixed(3));
    }
    if (!reference) {
      const latest = await (await fetch(url)).text();
      assert.ok(latest.includes('RATTLE_EDIT_rp_10_END'));
      const error = wait(ws,msg=>msg.type==='error').then(()=>false,e=> {
        if (e.message.includes('Timeout')) throw e;
        return true;
      });
      fs.writeFileSync('App.tsx','const = ;');
      assert.ok(await error);
      const recovery = wait(ws,msg=>msg.type==='update');
      fs.writeFileSync('App.tsx',original);
      await recovery;
      const imports = wait(ws,msg=>msg.type==='reload' || msg.type==='update');
      fs.writeFileSync('added.js','globalThis.addedByEdit = true;');
      fs.writeFileSync('App.tsx',original+'\nrequire("./added");\n');
      const msg = await imports;
      assert.equal(msg.type,'update');
      assert.equal(msg.added.length,1);
      assert.ok(runtime.__rattleApply(msg));
      assert.equal(runtime.addedByEdit,true);
    }
    const sorted = [...samples].sort((a,b)=>a-b);
    return {initialMs,samples,medianMs:+((sorted[4]+sorted[5])/2).toFixed(3)};
  } finally {
    ws?.terminate();
    await server.close();
    fs.writeFileSync('App.tsx',original);
    fs.rmSync('added.js',{force:true});
  }
}

async function main() {
  const root = fs.realpathSync(process.argv[2]);
  const app = createRequire(path.join(root,'package.json'));
  process.chdir(root);
  const original = fs.readFileSync('App.tsx','utf8');
  assert.ok(original.includes('templateFileName="App.tsx"'), 'Use a disposable RN 0.89.1 template');
  const smoke = process.env.HOT_SMOKE === '1';
  const report = {metroWatchman:!smoke,cpu:require('node:os').cpus()[0].model,node:process.version,
    metro:smoke ? undefined : app('metro/package.json').version,rn:app('react-native/package.json').version};
  for (const platform of ['ios','android']) {
    report[platform] = {};
    for (const reference of smoke ? [false] : platform==='ios' ? [true,false] : [false,true]) {
      const key = reference?'metro':'rattlepack';
      console.error(platform,key);
      report[platform][key] = await run(root,app,platform,original,reference);
      console.error(report[platform][key]);
    }
  }
  console.log(JSON.stringify(report,null,2));
}
main().catch(e=>{console.error(e); process.exitCode=1;});
