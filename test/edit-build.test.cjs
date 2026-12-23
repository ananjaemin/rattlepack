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

// Start the watch CLI on a one-file app. `hook` replaces fs.watch in the CLI.
async function watchCli(t, hook, { files = {}, args = () => [] } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-watch-cli-')));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  const file = path.join(root, 'index.js');
  const out = path.join(dir, 'out.js');
  const preload = path.join(dir, 'hook.cjs');
  fs.writeFileSync(file, 'globalThis.answer=1');
  for (const [name, { data, mode }] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), data, { mode });
  }
  fs.writeFileSync(preload, hook ?? '');
  await require('node:timers/promises').setTimeout(5);
  const child = require('node:child_process').spawn(
    process.execPath,
    [
      '--require',
      preload,
      require.resolve('../bundle/cli.cjs'),
      '--watch',
      '--root',
      root,
      '--out',
      out,
      '--workers',
      '1',
      ...args(dir),
    ],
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
  return {
    dir,
    file,
    next: async () => JSON.parse((await lines.next()).value),
    code: () => fs.readFileSync(out, 'utf8'),
    async stop() {
      child.kill('SIGTERM');
      assert.equal((await exit)[0], 0);
    },
  };
}

test('watch CLI emits an edited bundle and shuts down its worker', { timeout: 30000 }, async (t) => {
  const { file, next, code, stop } = await watchCli(t);
  await next();
  fs.writeFileSync(file, 'globalThis.answer=2345');
  const edited = await next();
  assert.ok(edited.timings.incremental);
  assert.equal(edited.transformed, 1);
  assert.match(code(), /answer=2345/);
  fs.writeFileSync(file, 'globalThis.answer=5432');
  assert.ok((await next()).timings.incremental);
  assert.match(code(), /answer=5432/);
  await stop();
});

// FSEvents can label an ordinary save as a rename. Force that label on every
// notification to cover it without depending on event timing.
test('watch CLI patches saves reported as renames and rebuilds replaced files', {
  timeout: 30000,
}, async (t) => {
  const { dir, file, next, code, stop } = await watchCli(
    t,
    `const fs = require('node:fs');
    const watch = fs.watch;
    fs.watch = (file, options, notify) => typeof options === 'function'
      ? watch(file, (_, name) => options('rename', name))
      : watch(file, options, (_, name) => notify('rename', name));`,
  );
  await next();
  for (const answer of [2345, 5432]) {
    fs.writeFileSync(file, 'globalThis.answer=' + answer);
    assert.ok((await next()).timings.incremental);
    assert.match(code(), new RegExp('answer=' + answer));
  }
  // Stage outside the watched root so only the replacement is reported.
  const staged = path.join(dir, 'staged.js');
  fs.writeFileSync(staged, 'globalThis.answer=6789');
  fs.renameSync(staged, file);
  assert.equal((await next()).timings.incremental, undefined);
  assert.match(code(), /answer=6789/);
  await stop();
});

// Save before the event loop polls again, when the direct watch is not yet
// registered, and drop recursive events as FSEvents can for a new directory.
test('watch CLI keeps a save made before its direct watch is registered', { timeout: 30000 }, async (t) => {
  const { next, code, stop } = await watchCli(
    t,
    `const fs = require('node:fs');
    const { watch } = fs;
    const { log } = console;
    fs.watch = (file, options, notify) => typeof options === 'function'
      ? watch(file, options)
      : watch(file, options, () => {});
    console.log = (line) => {
      console.log = log;
      log(line);
      fs.writeFileSync(require('node:path').join(__dirname, 'app/index.js'), 'globalThis.answer=777');
    };`,
  );
  await next();
  assert.ok((await next()).timings.incremental);
  assert.match(code(), /answer=777/);
  await stop();
});

test('watch CLI writes the maps, assets and bytecode of a clean build', { timeout: 60000 }, async (t) => {
  // Bytecode that repeats its input, and a map that leads to the end of each line.
  const compiler = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2), out = args[args.indexOf('-out') + 1], code = fs.readFileSync(args.at(-1));
const head = Buffer.alloc(8);
head.writeBigUInt64LE(0x1f1903c103bc1fc6n);
fs.writeFileSync(out, Buffer.concat([head, code]));
const lines = String(code).split('\\n').length;
fs.writeFileSync(out + '.map', JSON.stringify({ version: 3, sources: ['app.js'], names: [],
  mappings: ['AAA+wT', ...Array(lines - 1).fill('CACA')].join(',') }));
`;
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const pkg = (name) => ({ data: JSON.stringify({ name }) });
  const names = (dir) => ({
    code: path.join(dir, 'main.js'),
    map: path.join(dir, 'main.js.map'),
    assets: path.join(dir, 'assets'),
    hbc: path.join(dir, 'main.hbc'),
    hbcMap: path.join(dir, 'main.hbc.map'),
  });
  const flags = ({ map, assets, hbc, hbcMap }) => [
    ...['--map', map, '--assets', assets, '--hbc', hbc, '--hbc-map', hbcMap],
  ];
  const { dir, file, next, stop } = await watchCli(t, '', {
    files: {
      'package.json': { data: '{}' },
      'lib.js': { data: 'export const twice = (value) => {\n  return value * 2;\n};\n' },
      'other.js': { data: 'globalThis.other = true;' },
      'icon.png': { data: image },
      'node_modules/react-native/asset-registry.js': { data: 'exports.registerAsset = (asset) => asset;' },
      'node_modules/hermes-compiler/package.json': pkg('hermes-compiler'),
      'node_modules/hermes-compiler/hermesc/osx-bin/hermesc': { data: compiler, mode: 0o755 },
    },
    args: (dir) => ['--out', names(dir).code, ...flags(names(dir))],
  });
  const read = (target) => ({
    ...Object.fromEntries(
      ['code', 'map', 'hbc', 'hbcMap'].map((name) => [name, fs.readFileSync(target[name], 'latin1')]),
    ),
    assets: Object.fromEntries(
      (fs.existsSync(target.assets)
        ? fs.readdirSync(target.assets, { recursive: true, withFileTypes: true })
        : []
      )
        .filter((item) => item.isFile())
        .map((item) => path.join(item.parentPath, item.name))
        .map((item) => [path.relative(target.assets, item), fs.readFileSync(item, 'latin1')]),
    ),
  });
  const watched = names(dir);
  const clean = names(path.join(dir, 'clean'));
  const same = () => {
    require('node:child_process').execFileSync(
      process.execPath,
      [
        require.resolve('../bundle/cli.cjs'),
        '--root',
        path.dirname(file),
        '--workers',
        '1',
        '--out',
        clean.code,
        ...flags(clean),
      ],
      { env: { ...process.env, RATTLEPACK_CACHE_DIR: path.join(dir, 'clean-cache') } },
    );
    const result = read(watched);
    assert.deepEqual(result, read(clean));
    return result;
  };
  await next();
  assert.deepEqual(same().assets, {});
  const save = async (source, name = file) => {
    fs.writeFileSync(name, source);
    const { timings, hbcCached } = await next();
    assert.equal(hbcCached, false);
    return { timings, result: same() };
  };
  const added = await save(
    "import { twice } from './lib';\nglobalThis.answer = [twice(21), require('./icon.png')];\n",
  );
  assert.deepEqual(added.result.assets, { 'assets/icon.png': image.toString('latin1') });
  assert.match(added.result.hbcMap, /return value \* 2/);
  // A longer module moves the sections after it.
  fs.rmSync(watched.assets, { recursive: true });
  const longer = await save(
    "import { twice } from './lib';\n\n\nglobalThis.answer = [\n  twice(22),\n  require('./icon.png'),\n];\nglobalThis.more = 1;\n",
  );
  assert.ok(longer.timings.incremental);
  assert.notEqual(longer.result.map, added.result.map);
  // Another import, and the same assets.
  const imported = await save("import './other';\nglobalThis.answer = require('./icon.png');\n");
  assert.ok(imported.timings.relink);
  assert.match(imported.result.map, /other = true/);
  const changed = Buffer.concat([image, Buffer.from('more')]);
  const { result } = await save(changed, path.join(path.dirname(file), 'icon.png'));
  assert.deepEqual(result.assets, { 'assets/icon.png': changed.toString('latin1') });
  await stop();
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
