'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { incremental } = require('../bundle/incremental.cjs');
const { bundle } = require('../bundle/index.cjs');

function fixture(t, workers = 1) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-imports-')));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  const options = { root, workers, cacheDir: path.join(dir, 'cache') };
  const watch = incremental(options);
  t.after(async () => {
    await watch.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  function write(name, text) {
    const file = path.join(root, name);
    fs.writeFileSync(file, text);
    return file;
  }
  async function build(...files) {
    await delay(5);
    return watch.build(new Set(files));
  }
  async function compare(result) {
    const clean = await bundle({ ...options, cacheDir: false });
    assert.equal(result.modules, clean.modules);
    assert.ok(Buffer.from(result.code).equals(Buffer.from(clean.code)), 'bundle differs from clean build');
  }
  return { write, build, compare, options };
}

test('watch adds and prunes an import subtree without losing shared modules or earlier edits', async (t) => {
  const { write, build, compare, options } = fixture(t);
  const base = "require('./host'); require('./shared');";
  const added = "import './feature';\n" + base;
  write('index.js', base);
  write('host.js', 'globalThis.host=1;');
  write('shared.js', 'globalThis.shared=true;');
  write('feature.js', "require('./shared'); require('./leaf');");
  write('leaf.js', 'globalThis.leaf=1;');
  await build();
  const edited = await build(write('host.js', 'globalThis.host=12345;'));
  const original = Buffer.from(edited.code);
  const expanded = await build(write('index.js', added));
  await compare(expanded);
  assert.equal(expanded.timings.incremental, true);
  assert.equal(expanded.modules, edited.modules + 2);
  const changed = await build(write('leaf.js', 'globalThis.leaf=2;'));
  await compare(changed);
  assert.equal(changed.timings.incremental, true);
  const restored = await build(write('index.js', base));
  assert.equal(restored.timings.incremental, true);
  assert.ok(original.equals(Buffer.from(restored.code)));
  assert.ok(original.equals(Buffer.from(edited.code)), 'previous result was mutated');
  await compare(await bundle(options));
});

test('watch recovers from a missing nested import with no stale modules', async (t) => {
  const { write, build, compare } = fixture(t);
  write('index.js', 'globalThis.answer=0;');
  write('feature.js', "module.exports=require('./leaf');");
  await build();
  await assert.rejects(build(write('index.js', "globalThis.answer=require('./feature');")), /Cannot resolve/);
  await compare(await build(write('leaf.js', 'module.exports=42;')));
  const updated = await build(write('leaf.js', 'module.exports=43;'));
  await compare(updated);
  assert.equal(updated.timings.incremental, true);
});

test('repeated import changes preserve byte parity across worker and layout reuse', async (t) => {
  const { write, build, compare } = fixture(t);
  const plain = 'globalThis.loaded=true;';
  const withImport = "import './feature';\n" + plain;
  write('index.js', plain);
  write('feature.js', 'globalThis.version=1;');
  const baseline = Buffer.from((await build()).code);
  let expected;
  for (let i = 0; i < 10; i++) {
    const result = await build(write('index.js', i % 2 ? plain : withImport));
    assert.equal(result.timings.incremental, true);
    if (i === 0) {
      await compare(result);
      expected = Buffer.from(result.code);
    }
    assert.ok((i % 2 ? baseline : expected).equals(Buffer.from(result.code)), 'incorrect edit ' + i);
  }
  // The previously pruned module may have changed while it was outside the graph.
  const feature = write('feature.js', 'globalThis.version=2;');
  await build(feature);
  const reintroduced = await build(write('index.js', withImport));
  await compare(reintroduced);
  assert.equal(reintroduced.timings.incremental, true);
});

test('a batch introducing a cycle respects platform resolution and later prunes the cycle', async (t) => {
  const { write, build, compare } = fixture(t);
  const base = "require('./shared')";
  write('index.js', base);
  write('shared.js', 'globalThis.value=1');
  write('feature.js', 'throw Error("wrong platform")');
  write('feature.ios.js', "require('./child')");
  write('child.js', "require('./feature')");
  await build();
  const added = await build(
    write('index.js', base + ";require('./feature')"),
    write('shared.js', 'globalThis.value=2'),
  );
  assert.equal(added.timings.relink, true);
  assert.equal(added.modules, 4);
  await compare(added);
  const removed = await build(write('index.js', base));
  assert.equal(removed.timings.relink, true);
  assert.equal(removed.modules, 2);
  await compare(removed);
});

test('special modules use full discovery and can be removed incrementally', async (t) => {
  const { write, build, compare } = fixture(t);
  const base = 'globalThis.value=1';
  write('index.js', base);
  write('data.json', '{"value":42}');
  await build();
  const added = await build(write('index.js', "globalThis.value=require('./data.json').value"));
  assert.ok(!added.timings.incremental);
  await compare(added);
  const removed = await build(write('index.js', base));
  assert.ok(removed.timings.relink);
  await compare(removed);
});

test('adding a small package resolves its JS entry using the native resolver', async (t) => {
  const { write, options, build, compare } = fixture(t);
  fs.mkdirSync(path.join(options.root, 'node_modules', 'example'), { recursive: true });
  write('node_modules/example/package.json', '{"main":"main.js"}');
  write('node_modules/example/main.js', 'module.exports=123');
  write('index.js', 'globalThis.value=1');
  await build();
  const result = await build(write('index.js', "globalThis.value=require('example')"));
  assert.ok(result.timings.relink);
  await compare(result);
});

test('switching layouts refreshes pruned sources and rejects a changed subtree', async (t) => {
  const { write, build, compare } = fixture(t);
  const plain = 'globalThis.answer=0';
  const added = "globalThis.answer=require('./feature')";
  write('index.js', plain);
  write('feature.js', 'module.exports=1');
  write('child.js', 'module.exports=100');
  await build();
  const first = await build(write('index.js', added));
  const saved = Buffer.from(first.code);
  assert.ok(!first.timings.layoutHit);
  const removed = await build(write('index.js', plain));
  assert.ok(removed.timings.layoutHit);
  write('feature.js', 'module.exports="다른 값"');
  const second = await build(write('index.js', added + '+1'));
  assert.ok(second.timings.layoutHit);
  await compare(second);
  assert.ok(saved.equals(first.code));
  await build(write('index.js', plain));
  write('feature.js', "module.exports=require('./child')");
  const third = await build(write('index.js', added));
  assert.ok(!third.timings.layoutHit);
  await compare(third);
});

test('an intervening shared edit invalidates the alternate layout', async (t) => {
  const { write, build, compare } = fixture(t);
  const plain = "require('./shared')";
  write('index.js', plain);
  write('feature.js', 'globalThis.extra=1');
  write('shared.js', 'globalThis.shared=1');
  await build();
  await build(write('index.js', plain + ";require('./feature')"));
  await build(write('shared.js', 'globalThis.shared=42'));
  const removed = await build(write('index.js', plain));
  assert.ok(!removed.timings.layoutHit);
  await compare(removed);
});

test('never-seen imports keep canonical IDs, UTF-8 bodies and old outputs across ID width changes', async (t) => {
  const { write, build, compare } = fixture(t);
  const base = "require('./host');";
  write('index.js', base);
  write('host.js', "globalThis.host = require('./shared');");
  write('shared.js', "module.exports='🐍';");
  const imports = [];
  for (let i = 0; i < 12; i++) {
    write('new' + i + '.ts', 'globalThis.f' + i + " = require('./shared') + " + i + ';');
    imports.push("import './new" + i + "';");
  }
  await build();
  const outputs = [];
  for (let n = 1; n <= imports.length; n++) {
    const result = await build(write('index.js', imports.slice(0, n).join('\n') + base));
    assert.ok(result.timings.relink && !result.timings.layoutHit);
    assert.equal(result.transformed, 2);
    assert.equal(result.modules, n + 3);
    outputs.push([result.code, Buffer.from(result.code)]);
    if (n === 1 || n === 8 || n === 12) await compare(result);
    if (n === 5) await compare(await build(write('shared.js', "module.exports='한글👋';")));
  }
  for (const [code, copy] of outputs) assert.ok(copy.equals(code));
});

test('watch resolver resets directory observations between batches', async (t) => {
  const { createResolver } = require('../bundle/relink.cjs');
  const resolver = createResolver();
  t.after(() => resolver.close());
  const { write } = fixture(t);
  const entry = write('index.js', '');
  const base = write('target.ts', '');
  const row = [entry, './target', 'ios', 'import'].join('\t');
  const miss = [entry, './another', 'ios', 'require'].join('\t');
  assert.deepEqual(await resolver.resolve([row, miss]), [base, '']);
  const override = write('target.ios.ts', '');
  const another = write('another.js', '');
  assert.deepEqual(await resolver.resolve([row, miss]), [override, another]);
  fs.unlinkSync(override);
  assert.deepEqual(await resolver.resolve([row]), [base]);
});

test('wide package imports deduplicate shared edges and preserve cycles beyond 64 modules', async (t) => {
  const { write, build, compare, options } = fixture(t, 3);
  const pkg = 'node_modules/wide/';
  fs.mkdirSync(path.join(options.root, pkg), { recursive: true });
  write(pkg + 'package.json', JSON.stringify({ name: 'wide', main: 'index.js' }));
  const leaves = Array.from({ length: 96 }, (_, i) => {
    write(pkg + i + '.js', "module.exports=require('./shared')+" + i);
    return "require('./" + i + "')";
  });
  write(pkg + 'index.js', 'module.exports=[' + leaves.join(',') + ']');
  write(pkg + 'shared.js', "require('./index'); module.exports=1");
  const base = 'globalThis.wide=null';
  const added = "globalThis.wide=require('wide')";
  write('index.js', base);
  const initial = await build();
  const expanded = await build(write('index.js', added));
  assert.equal(expanded.timings.relink, true);
  assert.equal(expanded.modules, initial.modules + 98);
  assert.equal(expanded.transformed, 99);
  await compare(expanded);
  const removed = await build(write('index.js', base));
  assert.ok(Buffer.from(removed.code).equals(Buffer.from(initial.code)));
  write(pkg + 'shared.js', 'module.exports=42');
  const again = await build(write('index.js', added));
  assert.ok(again.timings.relink && !again.timings.layoutHit);
  await compare(again);
});
