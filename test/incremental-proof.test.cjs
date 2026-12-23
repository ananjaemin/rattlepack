'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { incremental } = require('../bundle/incremental.cjs');
const { bundle } = require('../bundle/index.cjs');

// Exercise every nonempty edit mask over four slots, including the importer.
// Save in reverse order so the production patcher must sort the batch.
test('fixed layouts match clean bytes across every four-slot edit mask', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rp-slots-')));
  const root = path.join(dir, 'app');
  fs.mkdirSync(root);
  const options = { root, workers: 1, sourceMap: 'out.map', cacheDir: path.join(dir, 'cache') };
  const watch = incremental(options, { reuseOutput: true });
  t.after(async () => {
    await watch.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const files = ['index.js', 'a.js', 'b.js', 'c.js'].map((name) => path.join(root, name));
  function write(i, value) {
    const head = i === 0 ? "require('./a'); require('./b'); require('./c');" : '';
    fs.writeFileSync(files[i], head + 'globalThis.slot' + i + '=' + JSON.stringify(value) + ';');
  }
  const values = ['x', '🟩'.repeat(8), '한글', ''];
  for (const [i, value] of values.entries()) write(i, value);
  await delay(5);
  await watch.build();
  for (let mask = 1; mask < 16; mask++) {
    const changed = new Set();
    for (let i = 3; i >= 0; i--) {
      if (!(mask & (1 << i))) continue;
      write(i, mask === 1 ? 'y' : values[(mask + i) % values.length] + mask);
      changed.add(files[i]);
    }
    const updated = await watch.build(changed);
    const clean = await bundle({ ...options, cacheDir: false });
    assert.ok(updated.timings.incremental && !updated.timings.relink);
    assert.equal(updated.transformed, changed.size);
    assert.ok(Buffer.from(updated.code).equals(Buffer.from(clean.code)), 'mask ' + mask);
    assert.ok(updated.map.equals(clean.map), 'map of mask ' + mask);
  }
});

test('native patch offsets preserve gaps and reject malformed or overflowing edits', async (t) => {
  const { createResolver } = require('../bundle/relink.cjs');
  const resolver = createResolver();
  t.after(() => resolver.close());
  // Zero-length gaps, growing and shrinking edits, an unchanged trailer.
  const rows = [
    [100, 0, 20, 5, 20, 40, 10, 50, 75, 40],
    [100, 10, 20, 1, 19, 21, 3],
    [10, 2, 11, 1],
    [10, 4, 4, 1],
    [10, 4, 6, 0],
    [10, 0, 1, 4294967295],
    [10, 0, 10, 4294967295],
    [10, 1, 10, 4294967295],
    [4294967296, 1, 2, 1],
    [10, 1, 2],
  ];
  const replies = await resolver.resolve(rows.map((r) => ['patch-v1', ...r].join('\t')));
  assert.deepEqual(
    replies.map((x) => JSON.parse(x)),
    [[0, 5, 25, 90], null, null, null, null, null, [0, 4294967295], null, null, null],
  );
});
