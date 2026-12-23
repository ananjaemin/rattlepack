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
  const options = { root, workers, sourceMap: 'out.map', cacheDir: path.join(dir, 'cache') };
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
    assert.ok(Buffer.from(result.map).equals(clean.map), 'map differs from clean build');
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
    if (i > 0) assert.equal(result.transformed, 0);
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
  assert.equal(removed.timings.layoutHit, true);
  assert.equal(removed.transformed, 0);
  const unchanged = await build(write('index.js', added + ';globalThis.extra=1'));
  assert.equal(unchanged.transformed, 1);
  assert.equal(unchanged.timings.layoutHit, true);
  await compare(unchanged);
  await build(write('index.js', base));
  write(pkg + 'shared.js', 'module.exports=42');
  const again = await build(write('index.js', added));
  assert.ok(again.timings.relink && !again.timings.layoutHit);
  await compare(again);
});

test('watch resolves SWC helpers from the tool when the app lacks them', async (t) => {
  const { write, options, build, compare } = fixture(t);
  const dir = 'node_modules/vendor/';
  fs.mkdirSync(path.join(options.root, dir), { recursive: true });
  write(dir + 'package.json', '{"main":"index.js"}');
  write(dir + 'index.js', "import value from './value'; export default value + 1;");
  write(dir + 'value.js', 'module.exports=41;');
  write('index.js', 'globalThis.value=0;');
  await build();
  const added = await build(write('index.js', "globalThis.value=require('vendor').default;"));
  assert.equal(added.timings.incremental, true);
  assert.ok(added.modules > 3);
  await compare(added);
  const context = {};
  require('node:vm').runInNewContext(added.code.toString(), context);
  assert.equal(context.value, 42);
});

test('an exact importer revert still checks contents of every returning file', async (t) => {
  const { write, build, compare } = fixture(t);
  const base = 'globalThis.answer=0;';
  const added = "globalThis.answer=require('./value');";
  write('index.js', base);
  const value = write('value.js', 'module.exports=10;');
  await build();
  const first = await build(write('index.js', added));
  const snapshot = Buffer.from(first.code);
  await build(write('index.js', base));
  const stat = fs.statSync(value);
  write('value.js', 'module.exports=11;');
  fs.utimesSync(value, stat.atime, stat.mtime);
  const returned = await build(write('index.js', added));
  assert.equal(returned.timings.layoutHit, true);
  assert.equal(returned.transformed, 1);
  assert.ok(!snapshot.equals(returned.code));
  assert.ok(snapshot.equals(first.code));
  await compare(returned);
});

test('streaming import batches drain before special-module fallback and restart after errors', async (t) => {
  const { write, build, compare } = fixture(t, 3);
  write('index.js', 'globalThis.start=1');
  write('data.json', '{"value":42}');
  const entry = Array.from({ length: 36 }, (_, i) => {
    write('part' + i + '.js', 'globalThis.part' + i + '=' + i);
    return "require('./part" + i + "')";
  }).join(';');
  await build();
  const result = await build(write('index.js', entry + ";globalThis.data=require('./data.json')"));
  assert.ok(!result.timings.incremental);
  await compare(result);
  await build(write('index.js', 'globalThis.start=2'));
  write('part10.js', 'let invalid = (');
  await assert.rejects(build(write('index.js', entry)), /part10.js/);
  write('part10.js', 'globalThis.fixed=true');
  await compare(await build(write('index.js', entry)));
});

test('wide sibling discovery checks package redirects, links, aliases and later layers', async (t) => {
  const { write, build, compare, options } = fixture(t, 3);
  for (const name of ['mapped', 'direct']) {
    const dir = 'node_modules/' + name + '/';
    fs.mkdirSync(path.join(options.root, dir), { recursive: true });
    write(
      dir + 'package.json',
      JSON.stringify({
        main: 'index.js',
        browser: name === 'mapped' ? { './p0.js': './override.js' } : undefined,
      }),
    );
    write(dir + 'override.js', 'export default 100;');
    write(dir + 'value.js', 'export default 5;');
    const lines = Array.from({ length: 24 }, (_, i) => {
      const file = dir + 'p' + i + '.js';
      if (i === 2) fs.symlinkSync('value.js', path.join(options.root, file));
      else write(file, "import n from './value.js'; const a=n+" + i + ';export default a;');
      return 'export { default as p' + i + " } from './p" + i + ".js';";
    });
    write(dir + 'index.js', lines.join('\n') + "\nexport { default as alias } from './p0.js';");
  }
  write('index.js', 'globalThis.result=0');
  await build();
  const result = await build(write('index.js', "globalThis.result=[require('mapped'),require('direct')]"));
  assert.equal(result.timings.incremental, true);
  await compare(result);
  const ctx = {};
  require('node:vm').runInNewContext(result.code.toString(), ctx);
  const [mapped, direct] = ctx.result;
  assert.equal(mapped.alias, 100);
  assert.equal(direct.alias, 5);
  assert.equal(direct.p2, 5);
  assert.equal(mapped.p23, 28);
});

test('barrel and default export optimizations reject ambiguous or executable prefixes', () => {
  const { esm } = require('../standalone/esm.cjs');
  const line = "export { default as value } from './a.js';";
  for (const source of [
    '/* a */ run(); /* b */ ' + line,
    line + 'run();',
    line + line,
    'const a = process.env.NODE_ENV; export default a;',
    'const a = require("./other"); export default a;',
  ])
    assert.equal(esm(source), undefined);
});
