// End-to-end JS generation with the app's Metro transform cache warmed.
const {bundle,createBundler} = require('../bundle/index.cjs');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createRequire} = require('node:module');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');

function hasAppMap(map) {
  return map.sections ? map.sections.some(section => hasAppMap(section.map)) :
    map.mappings.length > 0 && map.sources.some(f=>f.endsWith('App.tsx'));
}

async function main() {
  const root = fs.realpathSync(process.argv[2]);
  const app = createRequire(path.join(root, 'package.json'));
  process.chdir(root);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rp-bundle-'));
  const engine = process.env.ENGINE ?? 'metro';
  const report = {engine,node:process.version, cpu:os.cpus()[0].model, metro:app('metro/package.json').version,
    rn:app('react-native/package.json').version, workers:4, equalCache:process.env.EQUAL_CACHE === '1',
    maps:process.env.MAPS === '1', oneShot:process.env.ONESHOT === '1', platforms:{}};
  try {
    for (const platform of ['ios','android']) {
      const opts = {root, platform, workers:4, minify:true};
      if (process.env.MAPS === '1') opts.sourceMap = 'app.js.map';
      const metro = process.env.EQUAL_CACHE === '1' ? createBundler(root) : bundle;
      const base = await metro({...opts, reference:true});
      const rebuild = process.env.ONESHOT === '1' ? bundle : createBundler(root);
      const candidate = {...opts,engine};
      const initial = await rebuild(candidate);
      if (engine === 'rattle') {
        assert.ok(initial.modules >= 2 && initial.engine === 'standalone');
        assert.ok(initial.code.includes('App.tsx'));
        if (opts.sourceMap) assert.ok(hasAppMap(JSON.parse(initial.map)));
      } else {
        assert.ok(base.code === initial.code, platform + ' output differs from Metro');
        assert.ok(base.map === initial.map, 'Source maps differ');
      }
      const js = path.join(tmp, 'app.js');
      fs.writeFileSync(js, initial.code);
      const hermesc = path.join(path.dirname(app.resolve('hermes-compiler')), 'hermesc/osx-bin/hermesc');
      execFileSync(hermesc,['-w','-emit-binary','-out',js+'.hbc',js]);
      const pairs = [];
      const trials = engine === 'rattle' ? 10 : 4;
      for (let i=0;i<trials;i++) {
        const pair = {first: i%2 ? 'rattlepack' : 'metro'};
        for (const reference of [i%2 === 0, i%2 !== 0]) {
          const start = performance.now();
          const next = reference ? await metro({...opts, reference}) : await rebuild(candidate);
          pair[reference ? 'metro' : 'rattlepack'] = +(performance.now() - start).toFixed(2);
          const expected = reference ? base : initial;
          assert.ok(next.map === expected.map, 'Source map changed across replays');
          if (!reference) {
            pair.transformHits = next.hits;
            if (opts.sourceMap) pair.mapHit = next.mapHit;
          }
          assert.ok(next.code === expected.code, 'Bundle changed across replays');
        }
        pairs.push(pair);
      }
      const median = key => {
        const times = pairs.map(x=>x[key]).sort((a,b)=>a-b);
        return +((times[trials/2-1]+times[trials/2])/2).toFixed(2);
      };
      report.platforms[platform] = {modules:initial.modules, bytes:Buffer.byteLength(initial.code),
        hermesBytes:fs.statSync(js+'.hbc').size, byteIdentical:base.code === initial.code, transformed:initial.transformed, pairs,
        metroMs:median('metro'), rattlepackMs:median('rattlepack')};
      console.error(platform, report.platforms[platform]);
    }
    console.log(JSON.stringify(report,null,2));
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}
main().catch(error => { console.error(error); process.exitCode=1; });
