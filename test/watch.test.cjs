const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {applyDelta} = require('../graph/daemon.cjs');

test('watch coalesces sibling workspace edits, recovers after errors and shuts down', {timeout:30000}, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-watch-')));
  const app = path.join(root, 'app');
  const lib = path.join(root, 'lib');
  fs.mkdirSync(app);
  fs.mkdirSync(lib);
  const entry = path.join(app, 'index.js');
  const shared = path.join(lib, 'shared.js');
  fs.writeFileSync(entry, "import '../lib/shared';");
  fs.writeFileSync(shared, 'export default 1;');
  fs.writeFileSync(path.join(lib, 'new.js'), '');
  const child = spawn(process.execPath, [require.resolve('../graph/watch.cjs'), entry,
    '--root', app, '--root', lib, '--root', app, '--workers', '1', '--debounce', '100']);
  const exit = once(child, 'close');
  t.after(async () => {
    if (child.exitCode === null) child.kill('SIGKILL');
    await exit;
    fs.rmSync(root, {recursive:true, force:true});
  });
  const replies = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const errors = createInterface({input:child.stderr})[Symbol.asyncIterator]();
  const read = async () => JSON.parse((await replies.next()).value);
  const initial = await read();
  assert.equal(initial.modules.length, 2);
  for (let i=0; i<12; i++) fs.writeFileSync(shared, 'export default ' + i + ';');
  fs.writeFileSync(shared, "import './new';");
  const patch = await read();
  assert.equal(patch.delta, true);
  const expanded = applyDelta(initial, patch);
  assert.equal(expanded.modules.length, 3);
  fs.writeFileSync(shared, "import './missing';");
  assert.match((await errors.next()).value, /missing/);
  fs.writeFileSync(shared, 'export default 2;');
  const restored = applyDelta(expanded, await read());
  assert.equal(restored.modules.length, 2);
  child.kill('SIGTERM');
  assert.equal((await exit)[0], 0);
});
