'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const http = require('node:http');
const vm = require('node:vm');
const WebSocket = require('ws');
const {listen, clientSource} = require('../hot/transport.cjs');

const route = {platform:'ios', entry:'index.js'};
async function start(t) {
  const service = await listen({port:0, async getBundle({entry, platform}) {
    if (entry === 'broken.js') throw Error('transform failed');
    return {code:entry + '-' + platform, revision:1};
  }});
  t.after(() => service.close());
  return service;
}

test('local packager serves bundles and rejects unsafe requests', async t => {
  const {port} = await start(t);
  function get(path, headers) {
    return new Promise((resolve, reject) => {
      http.get({hostname:'127.0.0.1', port, path, headers}, response => {
        let body = '';
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => resolve([response.statusCode, body]));
      }).on('error', reject);
    });
  }
  assert.deepEqual(await get('/status'), [200, 'packager-status:running']);
  assert.deepEqual(await get('/index.bundle?platform=ios'), [200, 'index.js-ios']);
  assert.deepEqual(await get('/src/app.tsx.bundle?platform=android'), [200, 'src/app.tsx-android']);
  assert.deepEqual(await get('/index.bundle?platform=android', {Host:'10.0.2.2:' + port}), [200, 'index.js-android']);
  assert.deepEqual(await get('/broken.bundle?platform=ios'), [500, 'transform failed']);
  for (const path of ['/../index', '/%2e%2e/index', '//index', '/a\\b', '/.env']) {
    assert.equal((await get(path + '.bundle?platform=ios'))[0], 403);
  }
  for (const headers of [{Host:'external.test'}, {Host:'10.0.2.2'}, {Origin:'http://external.test'}, {'Sec-Fetch-Site':'cross-site'}]) {
    assert.equal((await get('/status', headers))[0], 403);
  }
});

test('status names the project the way the React Native CLI compares it', async t => {
  const root = '/Users/me/my app/앱';
  const {port,close} = await listen({port:0, root});
  t.after(close);
  const {headers} = await fetch('http://127.0.0.1:' + port + '/status');
  assert.equal(headers.get('x-react-native-project-root'), '/Users/me/my%20app/%EC%95%B1');
});

test('hot sockets isolate entries and platforms, reload stale clients and reject foreign origins', {timeout:5000}, async t => {
  const {port, broadcast} = await start(t);
  const host = '127.0.0.1:' + port;
  await (await fetch('http://' + host + '/index.bundle?platform=ios')).text();
  const url = 'ws://' + host + '/rattle-hot?platform=ios&entry=index.js&revision=1';
  const blocked = new WebSocket(url, {origin:'http://external.test'});
  await once(blocked, 'error');
  const ws = new WebSocket(url, {origin:'http://' + host});
  await once(ws, 'open');
  const message = once(ws, 'message');
  broadcast({...route, platform:'android', type:'reload', revision:2});
  broadcast({...route, entry:'other.js', type:'reload', revision:2});
  broadcast({...route, type:'update', revision:2});
  assert.deepEqual(JSON.parse((await message)[0]), {...route, type:'update', revision:2});
  const stale = new WebSocket(url);
  assert.deepEqual(JSON.parse((await once(stale, 'message'))[0]), {...route, type:'reload', revision:2});
});

test('injected client reconnects with last applied revision and reloads on refusal', () => {
  let socket, timer, reloads = 0, accepted = true;
  const context = {
    WebSocket:class {
      constructor(url) { this.url = url; socket = this; }
      close() { this.onclose(); }
    },
    setTimeout(fn) { timer = fn; },
    __rattleApply() { return accepted; },
    __rattleReload() { reloads++; },
  };
  vm.runInNewContext(clientSource({...route, host:'10.0.2.2:8081', revision:1}), context);
  assert.match(socket.url, /^ws:\/\/10\.0\.2\.2:8081\/.*revision=1$/);
  socket.onmessage({data:'{"type":"update","revision":2}'});
  socket.close();
  timer();
  timer = null;
  assert.match(socket.url, /revision=2$/);
  accepted = false;
  socket.onmessage({data:'{"type":"update","revision":3}'});
  assert.equal(reloads, 1);
  assert.equal(timer, null);
});

test('one missed patch is replayed and the client stays subscribed', {timeout:5000}, async t => {
  const {port,broadcast} = await start(t);
  const host = '127.0.0.1:' + port;
  await (await fetch('http://' + host + '/index.bundle?platform=ios')).text();
  const url = 'ws://' + host + '/rattle-hot?platform=ios&entry=index.js&revision=';
  const patch = {...route,type:'update',baseRevision:1,revision:2,modules:[[4,'a']]};
  broadcast(patch);
  broadcast({...route,type:'error',message:'syntax error'});
  const ws = new WebSocket(url + 1), received = [];
  ws.on('message',data=>received.push(JSON.parse(data)));
  while (received.length < 2) await once(ws,'message');
  // The build is still broken, so the client hears about that too.
  assert.deepEqual(received,[patch,{...route,type:'error',message:'syntax error'}]);
  const next = {...patch,baseRevision:2,revision:3};
  const message = once(ws,'message');
  broadcast(next);
  assert.deepEqual(JSON.parse((await message)[0]),next);
  for (const [base,revision,type] of [[1,3,'update'],[3,4,'reload'],[4,5,'update']]) {
    if (revision !== 3) broadcast({...patch,type,revision,baseRevision:base,modules:[[4,'x'.repeat(1024*1024)]]});
    const stale = new WebSocket(url + base);
    assert.equal(JSON.parse((await once(stale,'message'))[0]).type,'reload');
  }
});

test('client refuses an update built for a different base revision', () => {
  let socket, reloads = 0, calls = 0;
  const context = {
    WebSocket:class {
      constructor() { socket = this; }
      close() { this.onclose(); }
    },
    __rattleApply() { calls++; return true; },
    __rattleReload() { reloads++; },
  };
  vm.runInNewContext(clientSource({...route,host:'localhost:8081',revision:1}),context);
  socket.onmessage({data:'{"type":"update","baseRevision":2,"revision":3}'});
  assert.equal(calls,0);
  assert.equal(reloads,1);
});

test('asset routes select the exact platform, hash and density from the current bundle', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {indexAssets} = require('../hot/assets.cjs');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-assets-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const files = ['image.png','image@2x.png'].map(name=>path.join(dir,name));
  files.forEach((f,i)=>fs.writeFileSync(f,'density'+i));
  const index = indexAssets([{httpServerLocation:'/assets/images',name:'logo file',type:'png',
    scales:[1,2],files,hash:'v1'}]);
  const server = await listen({port:0,getAsset:({platform,asset})=>platform==='ios' && index.get(asset)});
  t.after(()=>server.close());
  const url = 'http://127.0.0.1:'+server.port+'/assets/images/logo%20file@2x.png?platform=ios&hash=v1';
  const response = await fetch(url);
  assert.equal(response.headers.get('content-type'),'image/png');
  assert.equal(await response.text(),'density1');
  assert.equal(await (await fetch(url.replace('@2x',''))).text(),'density0');
  for (const invalid of [url.replace('v1','v0'),url.replace('ios','android'),url.replace('@2x','@3x')])
    assert.equal((await fetch(invalid)).status,404);
  fs.unlinkSync(files[1]);
  fs.symlinkSync(files[0],files[1]);
  assert.equal((await fetch(url)).status,404);
});
