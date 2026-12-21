'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {bundle, createBundler} = require('../bundle/index.cjs');
async function main() {
  const tmp = fs.realpathSync(process.argv[2]);
  const root = path.join(tmp, 'package/template');
  process.chdir(root);
  for (const platform of ['ios', 'android']) {
    const opts = {root, platform, sourceMap:platform + '.map'};
    const reference = await bundle({...opts, reference:true});
    const code = fs.readFileSync(path.join(tmp, platform + '.js'), 'utf8');
    const map = fs.readFileSync(path.join(tmp, platform + '.map'), 'utf8');
    assert.ok(code === reference.code, platform + ' JS differs from Metro');
    assert.ok(map === reference.map, platform + ' map differs from Metro');
    assert.equal(JSON.parse(map).version, 3);
    console.log(platform, 'matches Metro JS and source map');
  }
  const build = createBundler(root);
  const initial = await build({});
  const entry = path.join(root, 'index.js');
  const original = fs.readFileSync(entry, 'utf8');
  try {
    fs.writeFileSync(entry, original + '\nconsole.log("RATTLEPACK_SMOKE_EDIT");\n');
    const edited = await build({});
    const reference = await bundle({root,reference:true});
    assert(edited.hits > 0);
    assert.notEqual(edited.code.length, initial.code.length);
    assert(edited.code.includes('RATTLEPACK_SMOKE_EDIT'));
    assert.ok(edited.code === reference.code, 'Warm edit differs from Metro');
    console.log('Verified warm edit with', edited.hits, 'transform hits');
  } finally {
    fs.writeFileSync(entry, original);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
