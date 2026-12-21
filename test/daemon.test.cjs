const test = require('node:test');
const assert = require('node:assert/strict');
const {spawn, execFile} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {promisify} = require('node:util');
const cli = require.resolve('../graph/daemon.cjs');
const {request} = require(cli);

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-'));
  const socket = path.join(dir, 'd');
  const child = spawn(process.execPath, [cli, 'serve', '--socket', socket]);
  const closed = once(child, 'close');
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  t.after(async () => {
    if (child.exitCode == null) child.kill();
    await closed;
    fs.rmSync(dir, {force: true, recursive: true});
  });
  await Promise.race([
    once(child.stdout, 'data'),
    closed.then(() => { throw new Error(stderr); }),
  ]);
  assert.equal(fs.statSync(socket).mode & 0o777, 0o600);
  const run = async (...args) => JSON.parse((await promisify(execFile)(
    process.execPath, [cli, ...args, '--socket', socket], {cwd: dir}
  )).stdout);
  return {dir, socket, child, closed, run};
}

test('private graph daemon serializes clients, recovers from errors and shuts down', {timeout: 15000}, async t => {
  const {dir, socket, closed, run} = await fixture(t);
  const entry = path.join(dir, 'index.js');
  fs.writeFileSync(entry, "require('./Button')");
  fs.writeFileSync(path.join(dir, 'Button.ios.js'), '');
  fs.writeFileSync(path.join(dir, 'Button.android.js'), '');
  const build = {op: 'build', entry, workers: 1};
  await assert.rejects(request(socket, {...build, workers: -1}), /workers/);
  const [ios, android] = await Promise.all([
    request(socket, build), request(socket, {...build, platform: 'android'}),
  ]);
  assert.equal(path.basename(ios.modules[1].path), 'Button.ios.js');
  assert.equal(path.basename(android.modules[1].path), 'Button.android.js');
  fs.writeFileSync(entry, 'export default 42;');
  const result = await run('build', 'index.js', '--platform', 'android', '--workers', '1', '--changed', 'index.js');
  assert.equal(result.modules.length, 1);
  assert.deepEqual(await run('stop'), {stopped: true});
  assert.equal((await closed)[0], 0);
  assert.equal(fs.existsSync(socket), false);
});

test('duplicate serve preserves the first listener and SIGTERM releases its socket', {timeout: 10000}, async t => {
  const {child, closed, socket, run} = await fixture(t);
  await assert.rejects(run('serve'), /EADDRINUSE/);
  assert.equal(fs.existsSync(socket), true);
  child.kill('SIGTERM');
  assert.equal((await closed)[0], 0);
  assert.equal(fs.existsSync(socket), false);
});

test('revisioned deltas reconstruct graph IDs and reset on stale bases', {timeout: 15000}, async t => {
  const {applyDelta} = require(cli);
  const {dir, run, socket} = await fixture(t);
  const entry = path.join(dir, 'entry.js');
  const source = path.join(dir, 'a.js');
  const removed = path.join(dir, 'b.js');
  const added = path.join(dir, 'c.js');
  fs.writeFileSync(entry, "require('./a'); require('./b')");
  fs.writeFileSync(source, 'export default 1');
  fs.writeFileSync(removed, '');
  fs.writeFileSync(added, "require('./a')");
  const args = {op: 'build', entry: fs.realpathSync(entry), workers: 1};
  const full = () => request(socket, args);
  const start = await full();
  assert.ok(Number.isSafeInteger(start.revision));
  const idle = await run('build', 'entry.js', '--workers', '1', '--since', String(start.revision));
  assert.equal(idle.delta, true);
  assert.equal(idle.revision, start.revision);
  assert.deepEqual(idle.upserts, []);
  assert.equal(idle.order, undefined);
  assert.equal(idle.modules, undefined);
  await assert.rejects(request(socket, {...args, since: -1}), /revision/);

  fs.writeFileSync(source, 'export default 2');
  const changed = await request(socket, {...args, since: start.revision, changed: [source]});
  assert.deepEqual(changed.upserts.map(m => m.path), [fs.realpathSync(source)]);
  assert.deepEqual(changed.affected, [1, 0]);
  assert.equal(changed.modulePaths, undefined);
  const current = applyDelta(start, changed);
  assert.notEqual(current.revision, start.revision);
  const stale = await request(socket, {...args, since: start.revision});
  assert.equal(stale.delta, undefined);
  assert.deepEqual(stale.modules, current.modules);

  fs.writeFileSync(entry, "require('./missing')");
  await assert.rejects(request(socket, {...args, since: current.revision, changed: [entry]}), /missing/);
  fs.writeFileSync(entry, "require('./c'); require('./a')");
  const edit = await request(socket, {...args, since: current.revision, changed: [entry]});
  assert.equal(edit.delta, true);
  assert.deepEqual(edit.removed, [fs.realpathSync(removed)]);
  assert.deepEqual(edit.upserts.map(m => m.path), [entry, added].map(f => fs.realpathSync(f)));
  assert.throws(() => applyDelta(start, edit), /revision mismatch/);
  const rebuilt = applyDelta(current, edit);
  const check = await full();
  for (const field of ['modules', 'order', 'cycles', 'revision']) {
    assert.deepEqual(rebuilt[field], check[field]);
  }
  const switched = await request(socket, {...args, platform: 'android', since: rebuilt.revision});
  assert.equal(switched.delta, undefined);
  assert.notEqual(switched.revision, rebuilt.revision);
  assert.equal(applyDelta(rebuilt, switched), switched);
});
