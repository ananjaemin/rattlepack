'use strict';

const {serveAsset} = require('./assets.cjs');
const http = require('node:http');
const {once} = require('node:events');
const {WebSocketServer, WebSocket} = require('ws');
const devTools = require('./devtools.cjs');

function target(entry, platform) {
  if (!['ios', 'android'].includes(platform) || !entry || entry.length > 512 ||
      !entry.split('/').every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part)) ||
      !/\.[jt]sx?$/.test(entry)) return null;
  return {entry, platform, key: platform + ':' + entry};
}

function parse(req, port, main) {
  const {host, origin} = req.headers;
  // Android emulators reach this machine's loopback through 10.0.2.2. Their
  // native WebSocket implementation may set Origin automatically. A device on
  // the network names the address it connected to. A page that points its own
  // domain at this machine does not.
  const {localAddress} = req.socket;
  const local = localAddress === '127.0.0.1';
  if (!(local ? ['localhost', '127.0.0.1', '10.0.2.2'] : [localAddress]).some(name => host === name + ':' + port) ||
      (origin !== undefined && origin !== 'http://' + host)) return null;
  const [path, query] = req.url.split('?');
  const site = req.headers['sec-fetch-site'];
  // The debugger is the only page that a browser may open here. The page itself
  // reads the source maps.
  const page = devTools.paths.test(path);
  if (site !== undefined && site !== 'same-origin' && !(page && site === 'none')) return null;
  // A device registers itself and asks for the debugger to open here. Reading and
  // controlling the app through the debugger is only for this machine.
  if (page) return local || /^\/(inspector\/device|open-debugger)$/.test(path) ? {devTools:path} : null;
  if (req.method === 'POST' && path === '/symbolicate') return {symbolicate:true};
  if (req.method !== 'GET') return null;
  const params = new URLSearchParams(query);
  const platform = params.get('platform');
  if (path.startsWith('/assets/') && ['ios','android'].includes(platform)) {
    let asset;
    try { asset = decodeURIComponent(path); } catch { return null; }
    if (asset.split('/').some(part=>part==='..' || part==='.')) return null;
    return {asset,platform,hash:params.get('hash')};
  }
  if (path === '/status') return {status:true};
  if (path === '/message') return {message:true};
  const [, update, kind] = /^\/rattle-hot\/([^/]+\/-?\d+)\.(js|map)$/.exec(path) ?? [];
  if (update) return {[kind === 'js' ? 'script' : 'map']:{update, host}};
  if (path === '/rattle-hot') {
    const revision = params.get('revision');
    const route = target(params.get('entry'), platform);
    return route && revision ? {...route, revision} : null;
  }
  let [, name, type] = /^\/(.+)\.(bundle|map)$/.exec(path) ?? [];
  if (!name) return null;
  // What a debug build of an Expo app asks for, whatever its entry is.
  if (main && name === '.expo/.virtual-metro-entry') name = main;
  const route = target(/\.[jt]sx?$/.test(name) ? name : name + '.js', platform);
  const revision = params.get('revision');
  if (!route || type === 'bundle' && !revision) return route;
  return {[type === 'bundle' ? 'script' : 'map']:{revision, host}};
}

// React Native posts a stack and waits for the same stack with source positions.
async function answer(req, res, symbolicate) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) return res.writeHead(413,{Connection:'close'}).end('Too large');
    chunks.push(chunk);
  }
  let stack;
  try { ({stack} = JSON.parse(Buffer.concat(chunks))); } catch { /* Reported below. */ }
  if (!Array.isArray(stack) || stack.some(frame => typeof frame !== 'object' || !frame))
    return res.writeHead(400).end('Expected a stack');
  const result = JSON.stringify(await symbolicate(stack));
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(result);
}

async function listen({port = 8081, lan = false, heartbeat = 5000, root = '', main, getBundle, getAsset, getScript, getMap, symbolicate, getDevTools}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port');
  const revisions = new Map();
  // A client can miss the first edit between the initial GET and WS open.
  // Retain at most one bounded, revision-specific patch per route.
  const latest = new Map();
  // A client that connects while the build is broken runs the last good one.
  const errors = new Map();
  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const route = parse(req, port, main);
    const tools = route?.devTools && getDevTools?.(port);
    if (tools) {
      return tools.middleware(req, res, error => {
        if (res.headersSent) res.destroy();
        else res.writeHead(error?.status ?? (error ? 500 : 404)).end();
      });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    if (!route || route.revision || route.message) return res.writeHead(403).end('Forbidden');
    if (route.devTools) return res.writeHead(404).end('This project has no React Native DevTools');
    if (route.asset) return serveAsset(getAsset?.(route),route.hash,res);
    if (route.symbolicate) {
      return answer(req, res, symbolicate).catch(error => {
        if (res.headersSent) res.destroy();
        else res.writeHead(500).end(String(error.message));
      });
    }
    if (route.script || route.map) {
      let body;
      try { body = await (route.map ? getMap?.(route.map) : getScript?.(route.script)); }
      catch (error) { return res.writeHead(500).end(String(error.message)); }
      if (!body) return res.writeHead(404).end('Not found');
      res.setHeader('Content-Type', (route.map ? 'application/json' : 'application/javascript') + '; charset=utf-8');
      return res.end(body);
    }
    if (route.status) {
      // run-ios and run-android reuse a server only when this matches the app.
      // It must be written exactly the way the CLI writes its own side.
      res.setHeader('X-React-Native-Project-Root', new URL('file:///' + root).pathname.slice(1));
      return res.end('packager-status:running');
    }
    const {entry, platform, key} = route;
    const previous = revisions.get(key);
    try {
      const {code, revision} = await getBundle({entry, platform, host:req.headers.host});
      // An edit may have landed while this request was building.
      if (previous === revisions.get(key)) revisions.set(key, revision);
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.end(code);
    } catch (error) {
      if (!error.response) return res.writeHead(500).end(String(error.message));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.writeHead(500).end(JSON.stringify(error.response));
    }
  });
  const sockets = new WebSocketServer({noServer:true, maxPayload:1024});
  // React Native listens here for commands, even while no bundle is running.
  const apps = new WebSocketServer({noServer:true, maxPayload:1024 * 1024});
  const inspectors = new Set();
  server.on('upgrade', (req, socket, head) => {
    const route = parse(req, port);
    const inspector = route?.devTools && getDevTools?.(port)?.websocketEndpoints[route.devTools];
    if (inspector) {
      inspectors.add(inspector);
      return inspector.handleUpgrade(req, socket, head, ws => inspector.emit('connection', ws, req));
    }
    if (route?.message) {
      return apps.handleUpgrade(req, socket, head, ws => ws.on('error', () => ws.terminate()));
    }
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
          if (errors.has(key)) ws.send(errors.get(key));
          return;
        }
        ws.send(JSON.stringify({type:'reload', entry, platform, revision}));
        ws.close();
        return;
      }
      ws.routeKey = key;
      if (errors.has(key)) ws.send(errors.get(key));
    });
  });
  server.listen(port, lan ? '0.0.0.0' : '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
  // A connection over Wi-Fi can end without either side being told.
  const beat = lan && setInterval(() => {
    for (const ws of sockets.clients) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({type:'ping', every:heartbeat}));
  }, heartbeat);
  return {
    port,
    send(method) {
      for (const ws of apps.clients) ws.send(JSON.stringify({version:2, method}));
      return apps.clients.size;
    },
    broadcast(message) {
      const {key} = target(message.entry, message.platform);
      let payload;
      errors.delete(key);
      if (message.type === 'error') {
        payload = JSON.stringify(message);
        errors.set(key, payload);
      } else if (message.type !== 'clear') {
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
      clearInterval(beat);
      const closed = new Promise(resolve => server.close(resolve));
      server.closeAllConnections();
      for (const endpoint of [sockets, apps, ...inspectors]) {
        for (const ws of endpoint.clients) ws.terminate();
        endpoint.close();
      }
      await closed;
    },
  };
}

// This function is serialized into the app. Keep it independent of Node APIs.
function client(global, options) {
  var revision = options.revision;
  var stopped = false;
  var broken = false;
  var retry = 250;
  var silence;
  var updates = 'http://' + options.host + '/rattle-hot/';
  var base = 'ws://' + options.host + '/rattle-hot?platform=' + options.platform + '&entry=' + encodeURIComponent(options.entry);
  // LogBox recognizes the format of the message. The stack would only show
  // this file.
  function report(message) {
    var error = new Error(message);
    error.preventSymbolication = true;
    if (global.ErrorUtils) global.ErrorUtils.reportError(error);
    else console.error(message);
  }
  function reconnect() {
    if (stopped) return;
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 5000);
  }
  function connect() {
    var ws;
    try { ws = new global.WebSocket(base + '&revision=' + encodeURIComponent(revision)); }
    catch (error) { reconnect(); return; }
    ws.onopen = function () {
      retry = 250;
      // The build may have been fixed while the app was disconnected. The server
      // repeats an error that is still there.
      if (broken && global.__rattleClear) global.__rattleClear();
      broken = false;
    };
    ws.onclose = function () {
      clearTimeout(silence);
      reconnect();
    };
    ws.onmessage = function (event) {
      if (stopped) return;
      try {
        var msg = JSON.parse(event.data);
        if (msg.type === 'ping') {
          clearTimeout(silence);
          silence = setTimeout(function () {
            // Closing waits for an answer that may never come.
            ws.onclose = ws.onmessage = null;
            ws.close();
            reconnect();
          }, msg.every * 3);
          return;
        }
        // An update replaces the code that the shown errors belong to.
        if (global.__rattleClear) global.__rattleClear();
        broken = msg.type === 'error';
        if (msg.type === 'clear') return;
        if (broken) { report(msg.message); return; }
        if (msg.type === 'update' && (msg.baseRevision == null || msg.baseRevision === revision) &&
            global.__rattleApply(msg, updates + encodeURIComponent(msg.revision) + '/')) {
          revision = msg.revision;
          return;
        }
      } catch (error) { console.warn(error); }
      stopped = true;
      clearTimeout(silence);
      ws.close();
      global.__rattleReload();
    };
  }
  connect();
}

function clientSource({host, platform, entry, revision}) {
  return '\n;(' + client.toString() + ')(globalThis,' +
    JSON.stringify({host, platform, entry, revision}) + ');\n';
}

module.exports = {listen, clientSource};
