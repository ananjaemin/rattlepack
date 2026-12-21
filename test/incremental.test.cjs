const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {buildGraph} = require('../graph/index.cjs');
const {createSession} = require('../graph/incremental.cjs');

function fixture(t, sources) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'incremental graph-')));
  const at = name => path.join(root, name);
  function write(name, text) {
    fs.mkdirSync(path.dirname(at(name)), {recursive: true});
    fs.writeFileSync(at(name), text);
  }
  for (const [name, text] of Object.entries(sources)) write(name, text);
  const entry = at('entry.js');
  const options = {platform: 'ios', workers: 2};
  const session = createSession(entry, options);
  t.after(async () => {
    try { await session.close(); }
    finally { fs.rmSync(root, {recursive: true, force: true}); }
  });
  const build = (...names) => session.build(names.map(at));
  // Structural hints can include removed files or package manifests, which
  // have no module id in the new graph. Only compare affected for live edits.
  async function parity(result, changed) {
    const fresh = await buildGraph(entry, {...options, changed: (changed ?? []).map(at)});
    for (const field of ['modules', 'order', 'cycles']) {
      assert.deepEqual(result[field], fresh[field], field);
    }
    if (changed) assert.deepEqual(result.affected, fresh.affected);
  }
  return {at, entry, write, build, parity};
}

test('incremental session skips unchanged parsing and propagates edits through a cycle', async t => {
  const {build, write, parity} = fixture(t, {
    'entry.js': "import './a'; import './other';",
    'a.js': "import './b';",
    'b.js': "import './a'; export const x = 1;",
    'other.js': '',
    'leaf.js': '',
  });
  const cold = await build();
  await parity(cold, []);
  assert.equal(cold.cycles.length, 1);
  const warm = await build();
  assert.equal(warm.stats.parsed, 0);
  assert.equal(warm.stats.reused, 4);
  assert.deepEqual(warm.affected, []);
  write('b.js', "import './a'; export const x = 2;");
  const edit = await build('b.js');
  await parity(edit, ['b.js']);
  assert.equal(edit.stats.parsed, 1);
  assert.equal(edit.stats.reused, 3);
  write('b.js', "import('./leaf');");
  const added = await build('b.js');
  await parity(added, ['b.js']);
  assert.equal(added.cycles.length, 0);
  assert.equal(added.modules.length, 5);
  write('entry.js', "import './other';");
  const dropped = await build('entry.js');
  await parity(dropped, ['entry.js']);
  assert.equal(dropped.modules.length, 2);
});

test('same-size import change without explicit hints switches the reachable module', async t => {
  const {build, write, parity} = fixture(t, {
    'entry.js': "import './a';", 'a.js': '', 'b.js': '',
  });
  await build();
  write('entry.js', "import './b';");
  const changed = await build();
  await parity(changed, ['entry.js']);
  assert.deepEqual((await build()).affected, []);
});

test('platform additions, deletions and changed package exports invalidate resolution', async t => {
  const manifest = 'node_modules/lib/package.json';
  const {at, build, write, parity} = fixture(t, {
    'entry.js': "import './button'; import 'lib';",
    'button.native.js': '',
    [manifest]: '{"exports":"./a.js"}',
    'node_modules/lib/a.js': '',
    'node_modules/lib/b.js': '',
  });
  await build();
  write('button.ios.js', '');
  await parity(await build('button.ios.js'));
  fs.unlinkSync(at('button.ios.js'));
  await parity(await build('button.ios.js'));
  write(manifest, '{"exports":"./b.js"}');
  await parity(await build(manifest));
});

test('a failed update cannot poison the next incremental build', async t => {
  const {build, write, parity} = fixture(t, {
    'entry.js': "import './a';", 'a.js': '', 'b.js': '',
  });
  await build();
  write('a.js', "import './missing';");
  await assert.rejects(build('a.js'), /missing/);
  await assert.rejects(build(), /missing/);
  write('a.js', "import './b';");
  await parity(await build('a.js'), ['a.js']);
});

test('automatic resolution changes propagate to importers without change hints', async t => {
  const {build, write, at} = fixture(t, {
    'entry.js': "import './child';", 'child.js': "import './button';", 'button.js': '',
  });
  await build();
  write('button.ios.js', '');
  const next = await build();
  assert.equal(next.modules[2].path, at('button.ios.js'));
  assert.deepEqual(next.affected, [1, 0]);
});

test('explicit mode handles removed dependencies and closes cleanly', async t => {
  const {entry, write, at} = fixture(t, {
    'entry.js': "import './main';", 'main.js': '', 'main.ios.js': '',
  });
  const session = createSession(entry, {workers: 1, explicit: true});
  t.after(() => session.close());
  await session.build();
  assert.equal((await session.build()).stats.parsed, 0);
  fs.unlinkSync(at('main.ios.js'));
  assert.equal((await session.build([at('main.ios.js')])).modules[1].path, at('main.js'));
  write('main.js', 'export default 1;');
  assert.equal((await session.build([at('main.js')])).stats.parsed, 1);
  await session.close();
  await assert.rejects(session.build(), /closed/);
});

test('explicit retarget to a module already in the graph remaps delta paths', async t => {
  const {at, entry, parity} = fixture(t, {
    'entry.js': "import './alias'; import './b';", 'a.js': '', 'b.js': '',
  });
  fs.symlinkSync('a.js', at('alias.js'));
  const session = createSession(entry, {workers: 1, explicit: true});
  t.after(() => session.close());
  const first = await session.build();
  fs.unlinkSync(at('alias.js'));
  fs.symlinkSync('b.js', at('alias.js'));
  const patch = await session.build([at('alias.js')], first.revision);
  const merged = require('../graph/daemon.cjs').applyDelta(first, patch);
  await parity(merged);
  assert.deepEqual(patch.removed, [at('a.js')]);
  assert.ok(merged.affected.includes(0));
});

test('automatic polling follows a retargeted entry symlink outside observed directories', async t => {
  const {at, build, parity} = fixture(t, {
    'src/a.js': 'export default 1;', 'src/b.js': 'export default 2;',
  });
  fs.symlinkSync('src/a.js', at('entry.js'));
  await build();
  fs.unlinkSync(at('entry.js'));
  fs.symlinkSync('src/b.js', at('entry.js'));
  const next = await build();
  await parity(next);
  assert.deepEqual(next.affected, [0]);
});
