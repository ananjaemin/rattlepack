'use strict';
const { checkRegistration } = require('../../../scripts/check-registration.cjs');
const { bundle } = require('../../../bundle/index.cjs');
const edits = require('./edits.cjs');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const root = fs.realpathSync(process.argv[2]);
const file = path.join(root, 'index.js');
const samples = JSON.parse(fs.readFileSync(process.argv[3]));
(async () => {
  assert.equal(fs.readFileSync(file, 'utf8'), edits[0].source);
  try {
    for (const i of [5, 6, 7, 8]) {
      const edit = edits[i];
      fs.writeFileSync(file, edit.source);
      const { code } = await bundle({ root, platform: 'ios', workers: 3, cacheDir: false });
      assert.equal(createHash('sha256').update(code).digest('hex'), samples[i - 1].hash);
      const ctx = checkRegistration(code, 'ios', 'WatchBench');
      assert.equal(ctx.__EDIT__, edit.marker);
      if (edit.added) {
        const lib = ctx.__LARGE__;
        assert.equal(lib.sum([10, 20, 12]), 42);
        assert.equal(lib.get({ nested: { value: 42 } }, 'nested.value'), 42);
        assert.equal(JSON.stringify(lib.chunk([1, 2, 3], 2)), '[[1,2],[3]]');
        assert.equal(lib.map([{ x: 42 }], 'x')[0], 42);
        assert.equal(lib.each, lib.forEach);
        assert.equal(typeof lib.each, 'function');
      } else assert.equal(ctx.__LARGE__, undefined);
      console.error(edit.kind, 'clean parity, registration and package check passed');
    }
  } finally {
    fs.writeFileSync(file, edits[0].source);
  }
})();
