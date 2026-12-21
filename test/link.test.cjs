const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const vm = require('node:vm');
const path = require('node:path');
const {link} = require('../bundle/index.cjs');
const {TransformCache} = require('../bundle/cache.cjs');

test('native linker orders sparse IDs, preserves UTF-8 and executes the entry', () => {
  const pre = 'const modules = new Map();';
  const modules = [
    [42, 'modules.set(42, () => modules.get(7)() + "!");'],
    [7, 'modules.set(7, () => `래틀\n\n팩`);'],
  ];
  const code = link(42, {pre, modules, post:'modules.get(42)()'}, new Map([[42,[7]],[7,[]]]));
  assert.equal(code, [pre, modules[1][1], modules[0][1], 'modules.get(42)()'].join('\n'));
  assert.equal(vm.runInNewContext(code), '래틀\n\n팩!');
});

test('native linker rejects duplicate IDs, dangling references, absent entry and invalid lengths', () => {
  for (const input of [
    '1 0 0\n1 1\n1 1\n\nab', '1 0 0\n1 1 2\n\na', '0 0 0\n1 1\n\na',
    '0 0 0\n0 2\n\na', '0 0 0\n0 1\n\nab', '0 1 0\n0 18446744073709551615\n\na',
  ]) {
    const run = spawnSync(path.resolve(__dirname, '../.darwin/rattlepack'), ['link'], {input, encoding:'utf8'});
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stdout, '');
  }
});

test('transform store uses complete byte keys, promotes hits and evicts the oldest record', () => {
  const store = new TransformCache(2);
  const keys = ['a', 'ab', 'b'].map(s => Buffer.from(s));
  store.set(keys[0], 1);
  store.set(keys[1], 2);
  assert.equal(store.get(Buffer.from('a')), 1);
  store.set(keys[2], 3);
  assert.equal(store.get(keys[1]), null);
  store.clear();
  assert.equal(store.get(keys[0]), null);
});

test('bundle output aliases cannot overwrite an entry or feed a watch loop', t => {
  const {checkOutputs} = require('../bundle/paths.cjs');
  const fs = require('node:fs');
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rp-paths-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  const file = path.join(tmp,'app.js');
  fs.writeFileSync(file, '');
  fs.symlinkSync(tmp, path.join(tmp,'alias'));
  assert.throws(() => checkOutputs(file,[path.join(tmp,'alias/app.js')]), /distinct/);
  assert.throws(() => checkOutputs(file,[path.join(tmp,'alias/new/out.js')],[tmp]), /outside/);
});

test('native linker assembles 100,000 reverse-ordered modules with exact byte parity', () => {
  const count = 100000;
  const modules = [];
  const refs = new Map();
  const expected = [];
  for (let id = 0; id < count; id++) {
    const code = 'register(' + id + ', "패키지");';
    expected.push(code);
    modules.push([id, code]);
    refs.set(id, id + 1 < count ? [id + 1] : []);
  }
  const actual = link(0, {pre:'', post:'', modules:modules.reverse()}, refs);
  assert.ok(actual === expected.join('\n'));
});
