'use strict';
// Time release builds and the dev server of real apps, as Xcode and a debug build see them:
// node bench/apps/run.cjs DIR ROUNDS OUT.json [app ...]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { WebSocket } = require('ws');

const [dir, rounds, out, ...only] = process.argv.slice(2);
const base = fs.realpathSync(dir);
const repo = path.resolve(__dirname, '../..');
const PORT = 8193;
const EDITS = 11;
const apps = {
  template: { edit: 'App.tsx', tools: ['metro', 'metro-swc', 'rollipop', 'rattlepack'] },
  // The SWC transformer leaves out React Compiler, which the app turns on. It does less work here.
  expo: { edit: 'src/app/index.tsx', tools: ['metro', 'metro-swc', 'rattlepack'] },
  // Its aliases, decorators and React Compiler are Babel plugins, which the SWC transformer does not run.
  rocket: { edit: 'app/views/SettingsView/index.tsx', tools: ['metro', 'rattlepack'], flags: ['--worklets'] },
};
const names = only.length ? only : Object.keys(apps);

const round1 = (value) => Math.round(value * 10) / 10;

// Seconds that all cores together were not idle.
const busy = () => os.cpus().reduce((sum, { times }) => sum + times.user + times.nice + times.sys + times.irq, 0) / 1000;

// CPU time and memory of a process and everything it started. Processes that share
// memory count it more than once. `others` is the part of the machine, in percent,
// that everything else used meanwhile.
function watch(pid) {
  const began = performance.now(), before = busy();
  const cpu = new Map();
  let peak = 0;
  const sample = () => {
    const children = new Map();
    const rows = new Map();
    for (const line of execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss=,time='], { encoding: 'utf8' }).split('\n')) {
      const [id, parent, rss, time] = line.trim().split(/\s+/);
      if (!time) continue;
      rows.set(id, { rss: Number(rss), time });
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(id);
    }
    let total = 0;
    const queue = [String(pid)];
    for (const id of queue) {
      const row = rows.get(id);
      if (!row) continue;
      total += row.rss;
      // A process that is exiting reports no time.
      cpu.set(id, Math.max(cpu.get(id) ?? 0, row.time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)));
      queue.push(...(children.get(id) ?? []));
    }
    peak = Math.max(peak, total);
  };
  const timer = setInterval(sample, 150);
  return () => {
    clearInterval(timer);
    const cpuSeconds = round1([...cpu.values()].reduce((a, b) => a + b, 0));
    const available = ((performance.now() - began) / 1000) * os.cpus().length;
    const others = Math.max(0, Math.round(((busy() - before - cpuSeconds) / available) * 100));
    return { cpuSeconds, peakMB: Math.round(peak / 1024), others };
  };
}

function idle() {
  const text = execFileSync('/usr/bin/top', ['-l', '2', '-n', '0', '-s', '2'], { encoding: 'utf8' });
  return Number(text.match(/([\d.]+)% idle/g).at(-1).split('%')[0]);
}
// Other work on the machine slows every tool, but not equally. Wait for a quiet
// moment, and measure a part again if it did not last. The times play no part in that.
const LIMIT = 40;
async function quiet() {
  while (idle() < 100 - LIMIT) await delay(3000);
}
let discarded = 0;
async function undisturbed(measure, name, tool) {
  const kept = {};
  for (;;) {
    const { edits, ...result } = await measure(name, tool);
    let missing = false;
    for (const [part, value] of Object.entries(result)) {
      if (kept[part]) continue;
      if (value.others > LIMIT) missing = true;
      else {
        kept[part] = value;
        // Made in the session that the first bundle started.
        if (edits && part === 'cold') kept.edits = edits;
      }
    }
    if (!missing) return kept;
    discarded++;
    console.error('disturbed', name, tool, JSON.stringify({ ...result, edits }));
  }
}

const size = (target) => Number(execFileSync('/usr/bin/du', ['-sk', target], { encoding: 'utf8' }).split('\t')[0]) / 1024;

function setup(name, tool) {
  const root = path.join(base, name);
  const work = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'rp-apps-'));
  // Metro and Expo keep their caches in TMPDIR.
  const env = {
    ...process.env,
    TMPDIR: work + '/cache/',
    RATTLEPACK_CACHE_DIR: work + '/cache/rattlepack',
    BENCH_TOOL: tool,
    EXPO_NO_TELEMETRY: '1',
    EXPO_OFFLINE: '1',
  };
  fs.mkdirSync(work + '/cache');
  if (tool === 'rollipop') {
    // It keeps its cache in the app.
    fs.mkdirSync(work + '/cache/rollipop');
    fs.rmSync(path.join(root, '.rollipop'), { recursive: true, force: true });
    fs.symlinkSync(work + '/cache/rollipop', path.join(root, '.rollipop'));
  }
  if (name === 'rocket') {
    const generated = path.join(root, 'node_modules/react-native-worklets/.worklets');
    fs.rmSync(generated, { recursive: true, force: true });
    fs.mkdirSync(generated);
  }
  return { root, work, env, tool, ours: tool === 'rattlepack', name, flags: tool === 'rattlepack' ? (apps[name].flags ?? []) : [] };
}

function clean({ root, work, tool }) {
  if (tool === 'rollipop') fs.rmSync(path.join(root, '.rollipop'), { force: true });
  fs.rmSync(work, { recursive: true, force: true });
}

// The command that Xcode runs with Hermes on, which leaves minifying to Hermes.
async function build({ root, work, env, ours, name, flags }, step) {
  const js = path.join(work, 'main.js');
  const args = ['--entry-file', name === 'expo' ? 'node_modules/expo-router/entry.js' : 'index.js', '--platform', 'ios',
    '--dev', 'false', '--minify', 'false', '--bundle-output', js, '--sourcemap-output', js + '.map',
    '--assets-dest', path.join(work, 'assets'), ...flags];
  const command =
    name !== 'expo'
      ? ['node_modules/react-native/cli.js', 'bundle']
      : ours
        ? [path.join(repo, 'native.cjs'), 'export:embed']
        : ['node_modules/expo/bin/cli', 'export:embed', '--bytecode', 'false'];
  await quiet();
  const log = fs.openSync(path.join(work, step + '.log'), 'w');
  const start = performance.now();
  const child = spawn(process.execPath, [...command, ...args], {
    cwd: root, env: { ...env, NODE_ENV: 'production' }, stdio: ['ignore', log, log],
  });
  const stop = watch(child.pid);
  const [code] = await once(child, 'exit');
  const ms = Math.round(performance.now() - start);
  const usage = stop();
  fs.closeSync(log);
  if (code) throw Error(fs.readFileSync(path.join(work, step + '.log'), 'utf8').slice(-3000));
  return { ms, ...usage, bytes: fs.statSync(js).size, map: fs.statSync(js + '.map').size, text: fs.readFileSync(js, 'utf8') };
}

async function release(name, tool) {
  const target = setup(name, tool);
  const file = path.join(target.root, apps[name].edit);
  const source = fs.readFileSync(file, 'utf8');
  try {
    const { text, ...cold } = await build(target, 'cold');
    assert.ok(!text.includes('BENCH_RELEASE'));
    const cacheMB = Math.round(size(target.work + '/cache'));
    fs.writeFileSync(file, source + "\nglobalThis.__BENCH__ = 'BENCH_RELEASE';\n");
    const { text: next, ...edited } = await build(target, 'edited');
    assert.ok(next.includes('BENCH_RELEASE'));
    return { cold, edited, cacheMB };
  } finally {
    fs.writeFileSync(file, source);
    clean(target);
  }
}

// Not fetch: in Node 24.22 a connection that breaks while the server starts can throw outside its promise.
async function get(url, options = {}) {
  const request = http.get(url, { agent: false, ...options });
  request.on('error', () => {});
  const [response] = await once(request, 'response');
  response.setEncoding('utf8');
  let text = '';
  for await (const chunk of response) text += chunk;
  if (response.statusCode !== 200) throw Error(url + ' ' + response.statusCode + ' ' + text.slice(0, 2000));
  return text;
}

async function serve(target, step) {
  const { root, work, env, ours, name, flags } = target;
  const host = '127.0.0.1:' + PORT;
  const command =
    name !== 'expo'
      ? ['node_modules/react-native/cli.js', 'start', '--port', String(PORT), '--no-interactive', ...flags]
      : ours
        ? [path.join(repo, 'hot/cli.cjs'), '--port', String(PORT), '--no-interactive']
        : ['node_modules/expo/bin/cli', 'start', '--port', String(PORT), '--localhost'];
  await quiet();
  const logFile = path.join(work, step + '.log');
  const log = fs.openSync(logFile, 'w');
  const start = performance.now();
  const child = spawn(process.execPath, [...command], { cwd: root, env, stdio: ['ignore', log, log], detached: true });
  const exited = once(child, 'exit');
  const stopWatch = watch(child.pid);
  const close = async () => {
    const usage = stopWatch();
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {}
    const timer = setTimeout(() => process.kill(-child.pid, 'SIGKILL'), 5000);
    await exited;
    clearTimeout(timer);
    fs.closeSync(log);
    return usage;
  };
  try {
    for (;;) {
      if (child.exitCode !== null) throw Error(fs.readFileSync(logFile, 'utf8').slice(-3000));
      try {
        await get('http://' + host + '/status');
        break;
      } catch {}
      if (performance.now() - start > 120000) throw Error('No server: ' + fs.readFileSync(logFile, 'utf8').slice(-3000));
      await delay(10);
    }
    const ready = performance.now();
    let url = 'http://' + host + '/index.bundle?platform=ios&dev=true&minify=false';
    if (name === 'expo') {
      url = ours
        ? url.replace('/index.bundle', '/.expo/.virtual-metro-entry.bundle')
        : JSON.parse(await get('http://' + host + '/', { headers: { 'expo-platform': 'ios', accept: 'application/expo+json' } }))
            .launchAsset.url.replace('localhost', '127.0.0.1');
    }
    const code = await get(url);
    const done = performance.now();
    return { host, url, code, close, first: { ms: Math.round(done - start), ready: Math.round(ready - start), bytes: code.length } };
  } catch (error) {
    await close();
    throw error;
  }
}

async function connect({ host, url, code }, tool) {
  let ws;
  if (tool === 'rattlepack') {
    const revision = code.match(/"revision":"([a-f0-9-]+)"/)[1];
    const entry = code.match(/"entry":"([^"]+)"/)[1];
    ws = new WebSocket('ws://' + host + '/rattle-hot?platform=ios&entry=' + encodeURIComponent(entry) + '&revision=' + revision);
    await once(ws, 'open');
  } else if (tool === 'rollipop') {
    ws = new WebSocket('ws://' + host + '/hot');
    await once(ws, 'open');
    ws.on('message', (data) => {
      const { type, filename } = JSON.parse(data);
      if (type === 'hmr:update') ws.send(JSON.stringify({ type: 'hmr:payload-delivered', filename }));
    });
    ws.send(JSON.stringify({ type: 'hmr:connected', clientId: 'bench', bundleEntry: 'index', platform: 'ios' }));
  } else {
    ws = new WebSocket('ws://' + host + '/hot');
    await once(ws, 'open');
    const registered = new Promise((resolve) => ws.on('message', (data) => JSON.parse(data).type === 'bundle-registered' && resolve()));
    ws.send(JSON.stringify({ type: 'register-entrypoints', entryPoints: [url] }));
    await registered;
  }
  return ws;
}

async function dev(name, tool) {
  const target = setup(name, tool);
  const file = path.join(target.root, apps[name].edit);
  const source = fs.readFileSync(file, 'utf8');
  try {
    const cold = await serve(target, 'cold');
    const edits = [];
    let usage;
    try {
      const ws = await connect(cold, tool);
      for (let i = 0; i < EDITS; i++) {
        await delay(400);
        const marker = 'BENCH_EDIT_' + i + '_END';
        const received = new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error('No update')), 60000);
          ws.on('message', function check(data) {
            const now = performance.now();
            const text = String(data);
            const type = JSON.parse(text).type.replace('hmr:', '');
            if (type === 'error' || type === 'reload') reject(Error(text.slice(0, 1000)));
            if (type !== 'update' || !text.includes(marker)) return;
            clearTimeout(timer);
            ws.off('message', check);
            resolve(now);
          });
        });
        const start = performance.now();
        fs.writeFileSync(file, source + "\nglobalThis.__BENCH__ = '" + marker + "';\n");
        edits.push(round1((await received) - start));
      }
      ws.terminate();
    } finally {
      fs.writeFileSync(file, source);
      await delay(500);
      usage = await cold.close();
    }
    const warm = await serve(target, 'warm');
    const { others } = await warm.close();
    return { cold: { ...cold.first, ...usage }, warm: { ...warm.first, others }, edits };
  } finally {
    fs.writeFileSync(file, source);
    clean(target);
  }
}

async function main() {
  const version = (name, id) => JSON.parse(fs.readFileSync(path.join(base, name, 'node_modules', id, 'package.json'))).version;
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
  const report = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out)) : {
    cpu: os.cpus()[0].model,
    node: process.version,
    revision,
    samples: [],
  };
  assert.equal(report.revision, revision, 'OUT.json was measured with another revision');
  for (let i = 0; i < Number(rounds); i++)
    for (const name of names) {
      const { tools } = apps[name];
      for (let j = 0; j < tools.length; j++) {
        const tool = tools[(i + j) % tools.length];
        // Go on where an interrupted run stopped.
        if (report.samples.filter((sample) => sample.app === name && sample.tool === tool).length > i) continue;
        const sample = { app: name, rn: version(name, 'react-native'), tool, release: await undisturbed(release, name, tool), dev: await undisturbed(dev, name, tool) };
        report.samples.push(sample);
        report.discarded = (report.discarded ?? 0) + discarded;
        discarded = 0;
        fs.writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
        console.error(i + 1, name, tool, JSON.stringify(sample.release), JSON.stringify(sample.dev));
      }
    }
}
main().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
