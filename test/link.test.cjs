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

test('native linker rejects duplicate IDs, dangling references, absent entry and malformed input', () => {
  const run = input => spawnSync(path.resolve(__dirname, '../.darwin/rattlepack'), ['link'], {input, encoding:'utf8'});
  assert.equal(run('1 -2\n1 -2 7\n').stdout, '-2\n1\n7\n');
  for (const input of [
    '1\n1 1\n', '1 2\n1\n', '0\n1\n', '1\n1 x\n', 'x\n1\n', '\n1\n', '1\n\n', '1\n', '',
    '1\n1\n2\n', '1\n1 18446744073709551615\n',
  ]) {
    const result = run(input);
    assert.equal(result.status, 2, JSON.stringify(input) + result.stderr);
    assert.equal(result.stdout, '');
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

test('map URL is relative to the bundle including symlinked parents and URL delimiters', t => {
  const {mapUrl} = require('../bundle/paths.cjs');
  const fs = require('node:fs');
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rp-map-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  fs.mkdirSync(path.join(tmp,'build/js'),{recursive:true});
  fs.symlinkSync(path.join(tmp,'build/js'),path.join(tmp,'alias'));
  const out = path.join(tmp,'alias/main.js');
  assert.equal(mapUrl(out,path.join(tmp,'build/js/main.map')),'main.map');
  assert.equal(mapUrl(out,path.join(tmp,'maps v2/app #1?.map')),'../../maps%20v2/app%20%231%3F.map');
});

test('bundle and map outputs cannot replace transitive imports through path aliases', t => {
  const {protectSources} = require('../bundle/paths.cjs');
  const fs = require('node:fs');
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rp-collision-'));
  t.after(() => fs.rmSync(tmp, {recursive:true, force:true}));
  fs.writeFileSync(path.join(tmp,'App.tsx'),'export default 42');
  fs.symlinkSync(tmp,path.join(tmp,'alias'));
  const source = fs.realpathSync(path.join(tmp,'App.tsx'));
  const graph = {dependencies:new Map([[source,{path:source}]])};
  const out = path.join(tmp,'app.js');
  assert.doesNotThrow(() => protectSources(graph,[out,undefined]));
  assert.throws(() => protectSources(graph,[source]), /overwrite/);
  assert.throws(() => protectSources(graph,[out,path.join(tmp,'alias/App.tsx')]), /overwrite/);
});

test('link preserves signed worklet IDs and sorts numeric hashes without truncation',()=>{
  const hash = 10372808092507;
  const modules = [[hash,'worklet'],[0,'main'],[-2,'runtime']];
  const refs = new Map([[0,[-2,hash]],[-2,[]],[hash,[-2]]]);
  assert.equal(link(0,{pre:'',modules,post:''},refs),'runtime\nmain\nworklet');
  assert.throws(()=>link(0,{pre:'',modules:[[Number.MAX_SAFE_INTEGER+1,'bad']],post:''},refs),/numeric/);
});
