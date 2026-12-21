'use strict';

const {spawn} = require('node:child_process');
const fs = require('node:fs');
const {createRequire} = require('node:module');
const {isDeepStrictEqual} = require('node:util');
const os = require('node:os');
const path = require('node:path');
const {setTimeout: delay} = require('node:timers/promises');
const {buildGraph, createGraphBuilder} = require('../graph/index.cjs');
const {request, applyDelta} = require('../graph/daemon.cjs');

const options = {platform: 'ios', workers: 4, explicit: process.env.EXPLICIT === '1'};
const ms = value => +value.toFixed(3);
const median = values => values.slice().sort((a, b) => a - b)[Math.floor(values.length / 2)];

function compare(graph, reference) {
  for (const key of ['modules', 'order', 'affected', 'cycles']) {
    if (!isDeepStrictEqual(graph[key], reference[key])) throw Error('Graph mismatch in ' + key);
  }
}

async function timed(run) {
  const start = performance.now();
  const graph = await run();
  const elapsed = performance.now() - start;
  const counts = {};
  for (const [key, value] of Object.entries(graph.stats ?? {})) {
    if (typeof value === 'number') counts[key] = value;
  }
  return {graph, sample: {ms: ms(elapsed), nodes: graph.modules.length,
    affected: graph.affected.length, counts}};
}

async function main() {
  if (process.argv.length !== 3) throw Error('Expected a disposable, installed RN template directory');
  const root = fs.realpathSync(process.argv[2]);
  const entry = fs.realpathSync(path.join(root, 'index.js'));
  const source = path.join(root, 'App.tsx');
  if (!fs.lstatSync(source).isFile()) throw Error('Expected a regular App.tsx');
  const original = fs.readFileSync(source);
  const app = createRequire(path.join(root, 'package.json'));
  const delta = process.env.DELTA === '1';
  const report = {delta, node: process.version, host: os.cpus()[0].model,
    reactNative: app('react-native/package.json').version, ...options};
  const tmp = fs.mkdtempSync('/tmp/rp-bench-');
  const socket = path.join(tmp, 'graph.sock');
  const extra = path.join(root, path.basename(tmp) + '.js');
  let daemon, closed, ready = false, created = false, lastWrite;
  let interrupted = false;
  function interrupt() { interrupted = true; }
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);

  try {
    // Keep the directory listing stable. Only App.tsx changes between calls.
    fs.writeFileSync(extra, 'export const added = 1;\n', {flag: 'wx'});
    created = true;
    daemon = spawn(process.execPath, [require.resolve('../graph/daemon.cjs'), 'serve', '--socket', socket],
      {cwd: root, stdio: ['ignore', 'ignore', 'inherit']});
    closed = new Promise(resolve => {
      daemon.once('error', resolve);
      daemon.once('close', resolve);
    });
    for (let i = 0; i < 500 && !fs.existsSync(socket); i++) {
      if (daemon.exitCode !== null || interrupted) throw Error('Daemon did not start');
      await delay(20);
    }
    if (!fs.existsSync(socket)) throw Error('Daemon startup timeout');
    ready = true;
    let previous;
    const call = async changed => {
      const response = await request(socket, {op: 'build', entry, ...options, changed,
        since: delta ? previous?.revision : undefined});
      if (delta && previous && !response.delta) throw Error('Expected a delta');
      previous = applyDelta(previous, response);
      return previous;
    };
    const cold = await timed(() => call([]));
    const base = await buildGraph(entry, options);
    compare(cold.graph, base);
    if (!base.modules.some(m => m.path === source)) throw Error('App.tsx is outside the graph');
    report.cold = cold.sample;
    const baseline = createGraphBuilder();
    compare(await baseline(entry, options), base);

    for (const [name, trials] of [['unchanged', 5], ['content', 5], ['edge', 3]]) {
      const samples = [];
      for (let i = 0; i < trials; i++) {
        if (interrupted) throw Error('Benchmark interrupted');
        const changed = name === 'unchanged' ? [] : [source];
        if (changed.length) {
          const suffix = name === 'content' ? '\n// revision ' + i + '\n'
            : i % 2 === 0 ? "\nimport './" + path.basename(extra) + "';\n" : '';
          lastWrite = Buffer.concat([original, Buffer.from(suffix)]);
          fs.writeFileSync(source, lastWrite);
        }
        const runDaemon = () => timed(() => call(changed));
        const runBaseline = () => timed(() => baseline(entry, {...options, changed}));
        let incremental, legacy;
        if (i % 2) {
          legacy = await runBaseline();
          incremental = await runDaemon();
        } else {
          incremental = await runDaemon();
          legacy = await runBaseline();
        }
        const reference = changed.length ? await buildGraph(entry, {...options, changed}) : base;
        compare(incremental.graph, reference);
        compare(legacy.graph, reference);
        if (name === 'edge' && reference.modules.some(m => m.path === extra) !== (i % 2 === 0))
          throw Error('Expected the extra module to toggle reachability');
        samples.push({daemon: incremental.sample, baseline: legacy.sample});
      }
      const daemonMs = median(samples.map(s => s.daemon.ms));
      const baselineMs = median(samples.map(s => s.baseline.ms));
      report[name] = {daemonMs, baselineMs, speedup: ms(baselineMs / daemonMs), samples};
    }
    report.parity = true;
  } finally {
    if (daemon) {
      if (ready && daemon.exitCode === null)
        await Promise.race([request(socket, {op: 'stop'}).catch(() => {}), delay(2000, null, {ref: false})]);
      if (daemon.exitCode === null) {
        await Promise.race([closed, delay(1500, null, {ref: false})]);
        if (daemon.exitCode === null && !daemon.signalCode) daemon.kill('SIGKILL');
      }
      await closed;
    }
    if (created) fs.rmSync(extra, {force: true});
    fs.rmSync(tmp, {recursive: true, force: true});
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    if (lastWrite) {
      if (!fs.readFileSync(source).equals(lastWrite)) throw Error('External edit detected, leaving App.tsx alone');
      fs.writeFileSync(source, original);
    }
  }
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => {console.error(error); process.exitCode = 1;});
