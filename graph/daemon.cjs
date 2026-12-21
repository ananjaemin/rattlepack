'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {parseArgs} = require('node:util');

function address(file) {
  const name = path.resolve(file);
  // Unix socket names are silently truncated by some Node/libuv versions.
  if (Buffer.byteLength(name) > 103) throw new Error('Socket path exceeds 103 bytes');
  return name;
}

// A request occupies one connection. Half-close after the JSON payload so
// neither side has to guess how many chunks make up a complete message.
function request(socketPath, message) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(message);
    const client = net.createConnection(address(socketPath));
    let data = '';
    client.setEncoding('utf8');
    client.on('error', reject);
    client.on('connect', () => client.end(body));
    client.on('data', chunk => { data += chunk; });
    client.on('end', () => {
      try {
        const reply = JSON.parse(data);
        if (reply.error) throw new Error(reply.error);
        resolve(reply.result);
      } catch (error) { reject(error); }
    });
  });
}

function serve(socketPath) {
  const socket = address(socketPath);
  let session, key, stopping = false;
  let queue = Promise.resolve();
  const idle = new Set();

  async function shutdown() {
    await session?.close();
    return {stopped: true};
  }

  function stop() {
    if (stopping) return queue;
    stopping = true;
    server.close();
    for (const peer of idle) peer.destroy();
    queue = queue.then(shutdown);
    return queue;
  }

  async function build({entry, platform = 'ios', workers = Math.min(4, os.availableParallelism()), changed = [], explicit = false, since}) {
    if (!path.isAbsolute(entry) || !Array.isArray(changed) ||
        changed.some(file => !path.isAbsolute(file))) throw new Error('Expected absolute file paths');
    if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw new Error('Expected 1–16 workers');
    if (typeof platform !== 'string' || !/^[\w-]+$/.test(platform)) throw new Error('Invalid platform');
    if (typeof explicit !== 'boolean') throw new Error('Invalid explicit mode');
    const nextKey = JSON.stringify([entry, platform, workers, explicit]);
    if (key !== nextKey) {
      await session?.close();
      session = undefined;
      key = undefined;
      session = require('./incremental.cjs').createSession(entry, {platform, workers, explicit});
      key = nextKey;
    }
    return session.build(changed, since);
  }

  const server = net.createServer({allowHalfOpen: true}, peer => {
    idle.add(peer);
    peer.setTimeout(10000, () => peer.destroy());
    peer.on('error', () => peer.destroy());
    peer.on('close', () => idle.delete(peer));
    let data = '';
    peer.setEncoding('utf8');
    peer.on('data', chunk => {
      data += chunk;
      if (data.length > 1024 * 1024) peer.destroy();
    });
    peer.on('end', () => {
      idle.delete(peer);
      peer.setTimeout(0);
      const fail = error => peer.end(JSON.stringify({error: error.message}));
      try {
        const message = JSON.parse(data);
        if (stopping) throw new Error('Daemon is stopping');
        if (message.op === 'stop') {
          stop().then(result => peer.end(JSON.stringify({result})), fail);
        } else if (message.op === 'build') {
          // Serialize through response encoding, even if the client disconnects.
          queue = queue.then(async () => {
            const result = await build(message);
            peer.end(JSON.stringify({result}));
          }).catch(fail);
        } else throw new Error('Unknown daemon operation');
      } catch (error) { fail(error); }
    });
  });
  function fatal(error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  server.on('error', fatal);
  // Never unlink a pre-existing socket: another project may own it.
  const mask = process.umask(0o077);
  try {
    server.listen(socket, () => {
      fs.chmodSync(socket, 0o600);
      process.on('SIGINT', () => stop().catch(fatal));
      process.on('SIGTERM', () => stop().catch(fatal));
      console.log('ready');
    });
  } finally { process.umask(mask); }
}

async function main() {
  const {values, positionals: [op, entry, ...extra]} = parseArgs({
    allowPositionals: true,
    options: {
      socket: {type: 'string'}, platform: {type: 'string'}, workers: {type: 'string'},
      changed: {type: 'string', multiple: true}, explicit: {type: 'boolean'}, since: {type: 'string'},
    },
  });
  if (!values.socket || !['build','serve','stop'].includes(op) || extra.length ||
      (op === 'build') !== !!entry)
    throw new Error('Usage: daemon serve|build ENTRY|stop --socket PATH [--platform ios --workers 4 --changed FILE --since N]');
  if (values.since !== undefined && (op !== 'build' || !/^\d+$/.test(values.since) ||
      !Number.isSafeInteger(Number(values.since)))) throw new Error('Invalid graph revision');
  if (op === 'serve') return serve(values.socket);
  const message = op === 'stop' ? {op} : {
    op, entry: path.resolve(entry), explicit: values.explicit, platform: values.platform,
    since: values.since === undefined ? undefined : Number(values.since),
    workers: values.workers === undefined ? undefined : Number(values.workers),
    changed: (values.changed || []).map(file => path.resolve(file)),
  };
  console.log(JSON.stringify(await request(values.socket, message)));
}

if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

// Merge by stable paths, never by the previous snapshot's numeric IDs.
function applyDelta(previous, reply) {
  if (!reply.delta) return reply;
  if (previous?.revision !== reply.baseRevision) throw new Error('Graph revision mismatch');
  const {revision, affected, stats, order = previous.order, cycles = previous.cycles} = reply;
  let modules = previous.modules;
  if (reply.modulePaths) {
    const records = new Map(modules.map(mod => [mod.path, mod]));
    for (const file of reply.removed) records.delete(file);
    for (const mod of reply.upserts) records.set(mod.path, mod);
    modules = reply.modulePaths.map(file => {
      if (!records.has(file)) throw new Error('Missing module in graph delta');
      return records.get(file);
    });
  } else if (reply.upserts.length) {
    const updates = new Map(reply.upserts.map(mod => [mod.path, mod]));
    modules = modules.map(mod => updates.get(mod.path) ?? mod);
  }
  return {revision, modules, affected, stats, order, cycles};
}

module.exports = {request, applyDelta};
