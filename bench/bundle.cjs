// End-to-end JS generation with the app's Metro transform cache warmed.
const {bundle,createBundler} = require('../bundle/index.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createRequire} = require('node:module');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');

async function main() {
  const root = fs.realpathSync(process.argv[2]);
  const app = createRequire(path.join(root, 'package.json'));
  process.chdir(root);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-bundle-'));
  const report = {node:process.version, cpu:os.cpus()[0].model, metro:app('metro/package.json').version,
    rn:app('react-native/package.json').version, workers:4, equalCache:process.env.EQUAL_CACHE === '1',
    maps:process.env.MAPS === '1', oneShot:process.env.ONESHOT === '1', platforms:{}};
  try {
    for (const platform of ['ios','android']) {
      const opts = {root, platform, workers:4, minify:true};
      if (process.env.MAPS === '1') opts.sourceMap = 'app.js.map';
      const metro = process.env.EQUAL_CACHE === '1' ? createBundler(root) : bundle;
      const base = await metro({...opts, reference:true});
      const rebuild = process.env.ONESHOT === '1' ? bundle : createBundler(root);
      const initial = await rebuild(opts);
      assert.ok(base.code === initial.code, platform + ' output differs from Metro');
      assert.ok(base.map === initial.map, 'Source maps differ');
      const js = path.join(tmp, 'app.js');
      fs.writeFileSync(js, initial.code);
      const hermesc = path.join(path.dirname(app.resolve('hermes-compiler')), 'hermesc/osx-bin/hermesc');
      execFileSync(hermesc,['-w','-emit-binary','-out',js+'.hbc',js]);
      const pairs = [];
      for (let i=0;i<4;i++) {
        const pair = {first: i%2 ? 'rattlepack' : 'metro'};
        for (const reference of [i%2 === 0, i%2 !== 0]) {
          const start = performance.now();
          const next = reference ? await metro({...opts, reference}) : await rebuild(opts);
          pair[reference ? 'metro' : 'rattlepack'] = +(performance.now() - start).toFixed(2);
          assert.ok(next.map === base.map, 'Source map changed across replays');
          if (!reference) pair.transformHits = next.hits;
          assert.ok(next.code === base.code, 'Bundle changed across replays');
        }
        pairs.push(pair);
      }
      const median = key => {
        const times = pairs.map(x=>x[key]).sort((a,b)=>a-b);
        return +((times[1]+times[2])/2).toFixed(2);
      };
      report.platforms[platform] = {modules:initial.modules, bytes:Buffer.byteLength(initial.code),
        hermesBytes:fs.statSync(js+'.hbc').size, byteIdentical:true, pairs,
        metroMs:median('metro'), rattlepackMs:median('rattlepack')};
      console.error(platform, report.platforms[platform]);
    }
    console.log(JSON.stringify(report,null,2));
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
main().catch(error => { console.error(error); process.exitCode=1; });
