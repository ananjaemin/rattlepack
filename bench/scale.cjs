'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createSession} = require('../graph/incremental.cjs');
const {applyDelta} = require('../graph/daemon.cjs');
const {buildGraph} = require('../graph/index.cjs');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');
const ms = start => +(performance.now() - start).toFixed(3);
const options = {platform: 'ios', workers: 3};

function summary(samples) {
  const sorted = samples.slice().sort((a, b) => a - b);
  const rank = p => sorted[Math.ceil(sorted.length * p) - 1];
  return {samples, p50: rank(0.5), ...(samples.length >= 20 ? {p95: rank(0.95)} : {})};
}

function chain(dir) {
  const nodes = 100000;
  const input = path.join(dir, 'edges.tsv');
  const edges = Array.from({length: nodes - 1}, (_, i) => i + '\t' + (i + 1));
  fs.writeFileSync(input, edges.join('\n'));
  const times = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const result = JSON.parse(execFileSync(binary, ['graph-core', input, String(nodes - 1)], {
      maxBuffer: 16 * 1024 * 1024, timeout: 30000, encoding: 'utf8',
    }));
    times.push(ms(start));
    assert.equal(result.order.length, nodes);
    assert.equal(result.affected.length, nodes);
    assert.equal(result.cycles.length, 0);
    for (let j = 0; j < nodes; j++) {
      assert.equal(result.order[j], j);
      assert.equal(result.affected[j], nodes - j - 1);
    }
  }
  return {nodes, edges: nodes - 1, nativeMs: summary(times)};
}

async function workspace(dir) {
  const entry = path.join(dir, 'index.js');
  const scope = path.join(dir, 'node_modules', '@fixture');
  fs.mkdirSync(scope, {recursive: true});
  const edits = [];
  const packages = 20;
  const imports = [];
  for (let n = 0; n < packages; n++) {
    const name = 'package-' + n;
    const root = path.join(dir, 'packages', name);
    fs.mkdirSync(root, {recursive: true});
    fs.symlinkSync(root, path.join(scope, name), 'dir');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
      name: '@fixture/' + name, exports: {'.': {'react-native': './entry.js'}},
    }));
    imports.push("import '@fixture/" + name + "';");
    const children = [];
    for (let i = 0; i < 99; i++) {
      children.push("import './leaf" + i + "';");
      const file = path.join(root, 'leaf' + i + '.js');
      fs.writeFileSync(file, 'export default 0;');
      if (i < 5) edits.push(file);
    }
    fs.writeFileSync(path.join(root, 'entry.js'), children.join('\n'));
  }
  fs.writeFileSync(entry, imports.join('\n'));
  const session = createSession(entry, options);
  try {
    const start = performance.now();
    let current = await session.build();
    const coldMs = ms(start);
    const nodes = packages * 100 + 1;
    assert.equal(current.modules.length, nodes);
    assert.equal(current.order.length, nodes);
    assert.equal(current.modules.reduce((sum, m) => sum + m.dependencies.length, 0), nodes - 1);
    const unchanged = [];
    for (let n = 0; n < 20; n++) {
      const tick = performance.now();
      const reply = await session.build([], current.revision);
      current = applyDelta(current, reply);
      unchanged.push(ms(tick));
      assert.equal(reply.delta, true);
      assert.equal(reply.upserts.length, 0);
      assert.equal(current.stats.parsed, 0);
      assert.equal(current.affected.length, 0);
    }
    const bursts = [];
    for (const [revision, kind] of ['content', 'addCycles', 'content', 'removeCycles'].entries()) {
      const cycle = revision === 1 || revision === 2;
      for (const file of edits) {
        fs.writeFileSync(file, (cycle ? "import './entry';\n" : '') + 'export default ' + (revision + 1) + ';');
      }
      const tick = performance.now();
      const patch = await session.build(edits, current.revision);
      current = applyDelta(current, patch);
      const incrementalMs = ms(tick);
      const fullStart = performance.now();
      const fresh = await buildGraph(entry, {...options, changed: edits});
      const fullMs = ms(fullStart);
      assert.equal(patch.delta, true);
      assert.equal(current.modules.length, nodes);
      assert.equal(current.stats.parsed, edits.length);
      assert.equal(current.affected.length, edits.length + packages + 1);
      assert.equal(current.cycles.length, cycle ? packages : 0);
      for (const key of ['modules', 'order', 'cycles', 'affected']) {
        assert.deepEqual(current[key], fresh[key], 'Fresh graph mismatch in ' + key);
      }
      bursts.push({kind, incrementalMs, fullMs, parsed: current.stats.parsed,
        affected: current.affected.length, cycles: current.cycles.length, upserts: patch.upserts.length});
    }
    return {packages, nodes, coldMs, unchangedMs: summary(unchanged), bursts, parity: true};
  } finally {
    await session.close();
  }
}

async function main() {
  const temp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-scale-')));
  try {
    const native = chain(temp);
    const monorepo = await workspace(temp);
    console.log(JSON.stringify({node: process.version, cpu: os.cpus()[0].model,
      ...options, native, monorepo}, null, 2));
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
