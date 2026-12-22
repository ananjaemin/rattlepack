const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {buildGraph, createGraphBuilder} = require('../graph/index.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'graph test-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const at = name => path.join(root, name);
  const write = (name, source) => fs.writeFileSync(at(name), source);
  return {at, write, entry: at('App.tsx')};
}

test('parallel graph has deterministic ids, cycle groups and affected modules', async t => {
  const {at, write, entry} = fixture(t);
  write('App.tsx', "import './a'; import('./b'); require('./logo.png');");
  write('logo.png', Buffer.from([137,80,78,71]));
  write('a.ios.ts', "import './b'");
  write('b.js', "require('./a')");
  const options = {changed: [at('b.js')]};
  const serial = await buildGraph(entry, {...options, workers: 1});
  const parallel = await buildGraph(entry, {...options, workers: 4});
  assert.deepEqual(parallel, serial);
  assert.deepEqual(parallel.modules.map(m => path.basename(m.path)), ['App.tsx','a.ios.ts','b.js','logo.png']);
  assert.equal(parallel.modules[0].dependencies[1].async, true);
  assert.deepEqual(parallel.cycles, [[1,2]]);
  assert.deepEqual(parallel.affected.sort(), [0,1,2]);
});

test('rebuild reuses unchanged source, updates resolution and drops stale edges', async t => {
  const {write, entry} = fixture(t);
  const build = createGraphBuilder();
  write('App.tsx', "import './a'");
  write('a.js', '');
  write('b.js', '');
  await build(entry, {workers: 2});
  write('a.ios.js', '');
  const second = await build(entry);
  assert.equal(second.stats.reused, 1);
  assert.equal(path.basename(second.modules[1].path), 'a.ios.js');
  write('App.tsx', "import './b'");
  const third = await build(entry);
  assert.equal(path.basename(third.modules[1].path), 'b.js');
  assert.equal((await build(entry)).stats.parsed, 0);
});

test('unresolved edges fail with the importer and specifier', async t => {
  const {write, entry} = fixture(t);
  write('App.tsx', "require('./missing')");
  await assert.rejects(buildGraph(entry, {workers: 1}), /App\.tsx:1:9 Cannot resolve "\.\/missing"/);
});
