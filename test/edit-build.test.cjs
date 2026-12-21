'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { incremental } = require('../bundle/incremental.cjs');
const { bundle } = require('../bundle/index.cjs');

function fixture(t, extra = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-edit-')));
  const root = path.join(dir, 'src');
  const options = { root, workers: 1, cacheDir: path.join(dir, 'cache'), ...extra };
  const watch = incremental(options);
  t.after(async () => {
    await watch.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const put = (name, source) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, source);
    return file;
  };
  // Match the watch debounce so freshly created inputs predate the cache snapshot.
  const build = async (...files) => {
    await require('node:timers/promises').setTimeout(3);
    return watch.build(new Set(files));
  };
  async function parity(fast, ...files) {
    const result = await build(...files);
    assert.equal(!!result.timings.incremental, fast);
    const fresh = await bundle({ ...options, cacheDir: false });
    assert.ok(Buffer.from(result.code).equals(Buffer.from(fresh.code)));
    if (fast) assert.equal(result.transformed, files.length);
    return result;
  }
  return { put, build, parity };
}

test('watch patches UTF-8 modules across edits, batches, reverts and graph changes', async (t) => {
  const { put, parity } = fixture(t);
  const entry = "globalThis.answer=[require('./a'),require('./b')]";
  put('index.js', entry);
  put('a.js', 'module.exports=1');
  put('b.js', 'module.exports=2');
  const base = await parity(false);
  await parity(true, put('a.js', 'module.exports="한글🐍"'));
  await parity(true, put('b.js', 'module.exports=222'));
  const restored = await parity(true, put('a.js', 'module.exports=1'), put('b.js', 'module.exports=2'));
  assert.ok(restored.code.equals(Buffer.from(base.code)));
  await parity(true, put('index.js', "globalThis.answer=[require('./b'),require('./a')]"));
  await parity(true, put('index.js', "globalThis.answer=require('./b')"));
  await parity(true, put('b.js', 'module.exports=3'));
});

test('a failed batch cannot leak partial changes into recovery', async (t) => {
  const { put, build, parity } = fixture(t);
  put('index.js', "globalThis.answer=require('./b')");
  put('b.js', 'module.exports=2');
  await build();
  await assert.rejects(
    build(put('index.js', "globalThis.answer=1+require('./b')"), put('b.js', 'module.exports=(')),
  );
  await parity(false, put('b.js', 'module.exports=3'));
  await parity(true, put('b.js', 'module.exports=4'));
  await parity(false, put('b.ios.js', 'module.exports=5'));
});

test('Babel input changes restart the worker and optional edges are rechecked', async (t) => {
  const { put, parity, build } = fixture(t, { babel: true });
  put(
    'node_modules/@babel/core/index.js',
    `
    exports.transformFromAstSync = (ast,source,{root})=>({code:source.replace('VALUE',require(root+'/plugin.cjs'))});
  `,
  );
  put('plugin.cjs', 'module.exports="1"');
  put('index.js', 'globalThis.answer=VALUE');
  await parity(false);
  await parity(true, put('index.js', 'globalThis.answer=2+VALUE'));
  await parity(false, put('plugin.cjs', 'module.exports="3"'));
  await parity(false, put('index.js', "try {require('./missing')} catch {}"));
  await assert.rejects(build(put('index.js', "require('./missing')")), /Cannot resolve/);
});

test('watch CLI emits an edited bundle and shuts down its worker', { timeout: 30000 }, async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-watch-cli-')));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  const file = path.join(root, 'index.js');
  const out = path.join(dir, 'out.js');
  fs.writeFileSync(file, 'globalThis.answer=1');
  await require('node:timers/promises').setTimeout(5);
  const child = require('node:child_process').spawn(
    process.execPath,
    [require.resolve('../bundle/cli.cjs'), '--watch', '--root', root, '--out', out, '--workers', '1'],
    {
      env: { ...process.env, RATTLEPACK_CACHE_DIR: path.join(dir, 'cache') },
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  const exit = require('node:events').once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGKILL');
    await exit;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const lines = require('node:readline').createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await lines.next()).value);
  await next();
  fs.writeFileSync(file, 'globalThis.answer=2345');
  const edited = await next();
  assert.ok(edited.timings.incremental);
  assert.equal(edited.transformed, 1);
  assert.match(fs.readFileSync(out, 'utf8'), /answer=2345/);
  fs.writeFileSync(file, 'globalThis.answer=5432');
  assert.ok((await next()).timings.incremental);
  assert.match(fs.readFileSync(out, 'utf8'), /answer=5432/);
  child.kill('SIGTERM');
  assert.equal((await exit)[0], 0);
});

test('parallel imports report Babel inputs discovered outside the importer worker', async (t) => {
  const { put, build, parity } = fixture(t, { babel: true, workers: 3 });
  put(
    'node_modules/@babel/core/index.js',
    `
    exports.transformFromAstSync = (ast,source,{root})=>({
      code:source.replace(/VALUE(\\d+)/g,(_,n)=>require(root+'/config'+n+'.js'))
    });
  `,
  );
  const baseline = [];
  const imports = [];
  for (let i = 0; i < 6; i++) {
    put('config' + i + '.js', 'module.exports=' + i);
    baseline.push("require('./config" + i + "')");
    put('leaf' + i + '.js', 'globalThis.item' + i + '=VALUE' + i);
    imports.push("require('./leaf" + i + "')");
  }
  put('index.js', baseline.join(';'));
  await build();
  const result = await build(put('index.js', baseline.concat(imports).join(';')));
  assert.ok(result.timings.relink);
  const updated = await parity(false, put('config1.js', 'module.exports=42'));
  assert.match(updated.code.toString(), /item1=42/);
});
