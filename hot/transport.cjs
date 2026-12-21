'use strict';

const {serveAsset} = require('./assets.cjs');
const http = require('node:http');
const {once} = require('node:events');
const {WebSocketServer, WebSocket} = require('ws');

function target(entry, platform) {
  if (!['ios', 'android'].includes(platform) || !entry || entry.length > 512 ||
      !entry.split('/').every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)) ||
      !/\.[jt]sx?$/.test(entry)) return null;
  return {entry, platform, key: platform + ':' + entry};
}

function parse(req, port) {
  const {host, origin} = req.headers;
  // Android's native WebSocket implementation may set Origin automatically.
  if (!['localhost', '127.0.0.1'].some(name => host === name + ':' + port) ||
      (origin !== undefined && origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] !== undefined ||
      req.method !== 'GET') return null;
  const [path, query] = req.url.split('?');
  const params = new URLSearchParams(query);
  const platform = params.get('platform');
  if (path.startsWith('/assets/') && ['ios','android'].includes(platform)) {
    let asset;
    try { asset = decodeURIComponent(path); } catch { return null; }
    if (asset.split('/').some(part=>part==='..' || part==='.')) return null;
    return {asset,platform,hash:params.get('hash')};
  }
  if (path === '/status') return {status:true};
  if (path === '/rattle-hot') {
    const revision = params.get('revision');
    const route = target(params.get('entry'), platform);
    return route && revision ? {...route, revision} : null;
  }
  if (!path.startsWith('/') || !path.endsWith('.bundle')) return null;
  const name = path.slice(1, -7);
  return target(/\.[jt]sx?$/.test(name) ? name : name + '.js', platform);
}

async function listen({port = 8081, getBundle, getAsset}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port');
  const revisions = new Map();
  // A client can miss the first edit between the initial GET and WS open.
  // Retain at most one bounded, revision-specific patch per route.
  const latest = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    const route = parse(req, port);
    if (!route || route.revision) return res.writeHead(403).end('Forbidden');
    if (route.asset) return serveAsset(getAsset?.(route),route.hash,res);
    if (route.status) return res.end('packager-status:running');
    const {entry, platform, key} = route;
    const previous = revisions.get(key);
    try {
      const {code, revision} = await getBundle({entry, platform});
      // An edit may have landed while this request was building.
      if (previous === revisions.get(key)) revisions.set(key, revision);
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(code);
    } catch (error) {
      res.writeHead(500).end(String(error.message));
    }
  });
  const sockets = new WebSocketServer({noServer:true, maxPayload:1024});
  server.on('upgrade', (req, socket, head) => {
    const route = parse(req, port);
    if (!route?.revision) return socket.destroy();
    sockets.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => ws.terminate());
      ws.on('message', () => ws.close(1008));
      const {key, entry, platform} = route;
      const revision = revisions.get(key);
      if (revision == null || String(revision) !== route.revision) {
        const patch = latest.get(key);
        if (patch && patch.revision === revision && patch.base === route.revision) {
          ws.routeKey = key;
          ws.send(patch.payload);
          return;
        }
        ws.send(JSON.stringify({type:'reload', entry, platform, revision}));
        ws.close();
        return;
      }
      ws.routeKey = key;
    });
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
  return {
    port,
    broadcast(message) {
      const {key} = target(message.entry, message.platform);
      let payload;
      if (message.type !== 'error') {
        latest.delete(key);
        if (message.type === 'update' && message.baseRevision != null &&
            message.baseRevision === revisions.get(key)) {
          payload = JSON.stringify(message);
          if (Buffer.byteLength(payload) <= 1024 * 1024) {
            latest.set(key,{base:String(message.baseRevision), revision:message.revision, payload});
          }
        }
        revisions.set(key, message.revision);
      }
      for (const ws of sockets.clients) {
        if (ws.routeKey !== key || ws.readyState !== WebSocket.OPEN) continue;
        // Force a stale client to reconnect rather than buffering unlimited edits.
        if (ws.bufferedAmount > 8 * 1024 * 1024) ws.terminate();
        else ws.send(payload ??= JSON.stringify(message));
      }
    },
    async close() {
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      for (const ws of sockets.clients) ws.terminate();
      sockets.close();
      await closed;
    },
  };
}

// This function is serialized into the app. Keep it independent of Node APIs.
function client(global, options) {
  var revision = options.revision;
  var stopped = false;
  var retry = 250;
  var url;
  try {
    var source = global.nativeModuleProxy && global.nativeModuleProxy.SourceCode;
    url = source && (source.scriptURL || (source.getConstants && source.getConstants().scriptURL));
  } catch (error) {
    // Bridgeless RN may have no SourceCode native module proxy.
  }
  var host = /^https?:\/\/(localhost|127\.0\.0\.1)(?=[:/])/.exec(url || '');
  var base = 'ws://' + (host ? host[1] : '127.0.0.1') + ':' + options.port +
    '/rattle-hot?platform=' + options.platform + '&entry=' + encodeURIComponent(options.entry);
  function reconnect() {
    if (stopped) return;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 5000);
  }
  function connect() {
    var ws;
    try { ws = new global.WebSocket(base + '&revision=' + encodeURIComponent(revision)); }
    catch (error) { reconnect(); return; }
    ws.onopen = function () { retry = 250; };
    ws.onclose = reconnect;
    ws.onmessage = function (event) {
      if (stopped) return;
      try {
        var msg = JSON.parse(event.data);
        if (msg.type === 'error') { console.warn(msg.message || msg.error); return; }
        if (msg.type === 'update' && (msg.baseRevision == null || msg.baseRevision === revision) &&
            global.__rattleApply(msg)) {
          revision = msg.revision;
          return;
        }
      } catch (error) { console.warn(error); }
      stopped = true;
      ws.close();
      global.__rattleReload();
    };
  }
  connect();
}

function clientSource({port, platform, entry, revision}) {
  return '\n;(' + client.toString() + ')(globalThis,' +
    JSON.stringify({port, platform, entry, revision}) + ');\n';
}

module.exports = {listen, clientSource};
