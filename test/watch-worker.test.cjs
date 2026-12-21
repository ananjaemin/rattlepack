'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { Worker } = require('node:worker_threads');
const { incremental } = require('../bundle/incremental.cjs');

async function fixture(t, workers = 1) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-worker-')));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  const file = path.join(root, 'index.js');
  const watch = incremental({ root, workers, cacheDir: path.join(dir, 'cache') });
  t.after(async () => {
    await watch.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.writeFileSync(file, 'globalThis.answer=1');
  await delay(5);
  await watch.build();
  return { file, watch };
}

test('close drains an active incremental transform and refuses later builds', {
  timeout: 15000,
}, async (t) => {
  const { file, watch } = await fixture(t);
  const post = Worker.prototype.postMessage;
  let closing;
  t.mock.method(Worker.prototype, 'postMessage', function (request, ...rest) {
    post.call(this, request, ...rest);
    if (request.incremental) closing = watch.close();
  });
  fs.writeFileSync(file, 'globalThis.answer=2');
  const result = await watch.build(new Set([file]));
  assert.ok(closing);
  assert.match(result.code.toString(), /answer=2/);
  await closing;
  await assert.rejects(watch.build(), /closed/);
});

test('an unexpected retained worker exit rebuilds the edit and recovers', { timeout: 15000 }, async (t) => {
  const { file, watch } = await fixture(t);
  const post = Worker.prototype.postMessage;
  let killed = false;
  t.mock.method(Worker.prototype, 'postMessage', function (request, ...rest) {
    if (!killed && request.incremental) {
      killed = true;
      void this.terminate();
      return;
    }
    post.call(this, request, ...rest);
  });
  fs.writeFileSync(file, 'globalThis.answer=3');
  const result = await watch.build(new Set([file]));
  assert.ok(killed);
  assert.match(result.code.toString(), /answer=3/);
  fs.writeFileSync(file, 'globalThis.answer=4');
  const next = await watch.build(new Set([file]));
  assert.ok(next.timings.incremental);
  assert.match(next.code.toString(), /answer=4/);
});

test('late recursive notification after replacing direct watches emits no duplicate build', (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-delayed-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  // An optional unresolved edge forces full discovery and fresh watch handles.
  fs.writeFileSync(path.join(root, 'index.js'), "try { require('./missing') } catch {}");
  const cli = require.resolve('../bundle/cli.cjs');
  const script = `
    const fs = require('node:fs');
    let direct, recursive, reports = 0;
    fs.watch = (path, options, callback) => {
      if (callback) recursive = callback;
      else if (path.endsWith('/index.js')) direct = options;
      return { on() {}, close() {} };
    };
    const log = console.log;
    console.log = line => {
      log(line);
      if (++reports === 1) {
        fs.writeFileSync('index.js', 'globalThis.answer=123');
        direct('change');
      } else if (reports === 2) {
        const timers = require('node:test').mock.method(globalThis, 'setTimeout');
        recursive('change', 'index.js');
        if (timers.mock.callCount()) process.exitCode = 1;
        timers.mock.restore();
        process.emit('SIGTERM');
      }
    };
    require(process.argv.splice(1,1)[0]);
  `;
  const lines = require('node:child_process').execFileSync(
    process.execPath,
    ['-e', script, cli, '--watch', '--workers', '1', '--root', root, '--out', path.join(dir, 'out.js')],
    {
      env: { ...process.env, RATTLEPACK_CACHE_DIR: path.join(dir, 'cache') },
      timeout: 15000,
      encoding: 'utf8',
    },
  );
  assert.equal(lines.trim().split('\n').length, 2);
  assert.match(fs.readFileSync(path.join(dir, 'out.js'), 'utf8'), /answer=123/);
});

test('losing a second worker during dependency expansion retries the complete edit', {
  timeout: 15000,
}, async (t) => {
  const { file, watch } = await fixture(t, 3);
  const post = Worker.prototype.postMessage;
  const seen = new Set();
  let killed = false;
  t.mock.method(Worker.prototype, 'postMessage', function (request, ...rest) {
    if (!killed && request.path?.endsWith('.js') && request.path !== file) {
      seen.add(this);
      if (seen.size === 2) {
        killed = true;
        void this.terminate();
        return;
      }
    }
    post.call(this, request, ...rest);
  });
  const imports = ['a', 'b', 'c'].map((name) => {
    fs.writeFileSync(path.join(path.dirname(file), name + '.js'), 'globalThis.loaded_' + name + '=1');
    return "require('./" + name + "')";
  });
  fs.writeFileSync(file, imports.join(';'));
  const result = await watch.build(new Set([file]));
  assert.ok(killed);
  assert.equal(result.modules, 4);
  for (const name of ['a', 'b', 'c']) assert.ok(result.code.toString().includes('loaded_' + name));
  fs.writeFileSync(file, 'globalThis.answer=5');
  const next = await watch.build(new Set([file]));
  assert.ok(next.timings.relink);
  assert.equal(next.modules, 1);
});
