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
  assert.deepEqual(await get('/broken.bundle?platform=ios'), [500, 'transform failed']);
  for (const path of ['/../index', '/%2e%2e/index', '//index', '/a\\b', '/.env']) {
    assert.equal((await get(path + '.bundle?platform=ios'))[0], 403);
  }
  for (const headers of [{Host:'external.test'}, {Origin:'http://external.test'}, {'Sec-Fetch-Site':'cross-site'}]) {
    assert.equal((await get('/status', headers))[0], 403);
  }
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
  vm.runInNewContext(clientSource({...route, port:8081, revision:1}), context);
  assert.match(socket.url, /revision=1$/);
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
