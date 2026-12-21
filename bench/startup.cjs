'use strict';
const {execFileSync} = require('node:child_process');
const {createRequire} = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');

async function once(root,dir,platform,engine,mode) {
  process.chdir(root);
  const dev = mode === 'dev';
  const app = createRequire(path.join(root,'package.json'));
  let result;
  if (engine === 'metro') {
    const metro = app('metro');
    const config = await metro.loadConfig({cwd:root,maxWorkers:4});
    config.resolver.useWatchman = false;
    config.reporter = {update(){}};
    config.cacheStores = [new (app('metro-cache').FileStore)({root:dir})];
    config.fileMapCacheDirectory = dir;
    result = await metro.runBuild(config,{entry:'index.js',platform,dev,minify:!dev,assets:true,sourceMap:false});
  } else {
    result = await require('../bundle/index.cjs').bundle({root,dev,minify:!dev,platform,cacheDir:dir,assets:true});
  }
  assert.ok(result.code.includes('App.tsx') && result.assets.length>=2);
  process.stdout.write(JSON.stringify({bytes:Buffer.byteLength(result.code),assets:result.assets.length,
    modules:result.modules,hits:result.hits,transformed:result.transformed,timings:result.timings}));
}

function measure(root) {
  const app = createRequire(path.join(root,'package.json'));
  const report = {cpu:os.cpus()[0].model,node:process.version,rn:app('react-native/package.json').version,
    metro:app('metro/package.json').version,workers:4,samples:[]};
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'rp-start-'));
  try {
    for (const platform of ['ios','android']) for (const mode of ['dev','release']) {
      for (let i=0;i<3;i++) {
        const sample = {platform,mode};
        for (const engine of (i+(platform==='ios'?0:1))%2 ? ['rattle','metro'] : ['metro','rattle']) {
          const dir = fs.mkdtempSync(path.join(base,engine));
          sample[engine] = {};
          for (const cache of ['empty','warm']) {
            const start = performance.now();
            const raw = execFileSync(process.execPath,[__filename,root,dir,platform,engine,mode],
              {encoding:'utf8',timeout:120000});
            const ms = +(performance.now()-start).toFixed(2);
            const details = JSON.parse(raw);
            if (engine==='rattle') assert.equal(details.transformed===0,cache==='warm');
            sample[engine][cache] = {ms,...details};
          }
          fs.rmSync(dir,{recursive:true,force:true});
        }
        report.samples.push(sample);
        console.error(platform,mode,i,sample.metro.empty.ms,sample.rattle.empty.ms,
          sample.metro.warm.ms,sample.rattle.warm.ms);
      }
    }
    console.log(JSON.stringify(report,null,2));
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
}
if (process.argv[3]) once(...process.argv.slice(2)).catch(error=>{console.error(error);process.exitCode=1;});
else measure(fs.realpathSync(process.argv[2]));
