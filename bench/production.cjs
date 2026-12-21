'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {gzipSync} = require('node:zlib');
const {execFileSync} = require('node:child_process');
const {createRequire} = require('node:module');
const assert = require('node:assert/strict');

const [, , project, fixture, engine, platform, dir] = process.argv;
const root = fs.realpathSync(project);
const app = createRequire(path.join(root,'package.json'));
const entries = {
  template:()=>'index.js',
  rntester:platform=>'tester/js/RNTesterApp.'+platform+'.js',
  rocket:()=>'app/i18n/index.ts',
};

async function build() {
  process.chdir(root);
  const entry = entries[fixture](platform);
  const options = {entry,platform,dev:false,minify:true,assets:true,sourceMap:false};
  let result;
  if (engine==='metro') {
    const metro = app('metro');
    const config = await metro.loadConfig({cwd:root,maxWorkers:4});
    config.reporter = {update(){}};
    config.resolver.useWatchman = false;
    config.cacheStores = [new (app('metro-cache').FileStore)({root:dir})];
    config.fileMapCacheDirectory = dir;
    result = await metro.runBuild(config,options);
  } else {
    result = await require('../bundle/index.cjs').bundle({...options,root,workers:4,cacheDir:dir});
  }
  fs.writeFileSync(path.join(dir,'app.js'),result.code);
  fs.writeFileSync(path.join(dir,'stats.json'),JSON.stringify({assets:result.assets.length,
    modules:result.modules,transformed:result.transformed}));
}

function measure() {
  const report = {fixture,cpu:os.cpus()[0].model,node:process.version,
    rn:app('react-native/package.json').version,metro:app('metro/package.json').version,
    hermes:app('hermes-compiler/package.json').version,workers:4,samples:[]};
  const hermesc = path.join(path.dirname(app.resolve('hermes-compiler')),'hermesc/osx-bin/hermesc');
  const base = fs.mkdtempSync(path.join(os.tmpdir(),'rp-production-'));
  try {
    for (const target of ['ios','android']) for (let i=0;i<3;i++) {
      const sample = {platform:target,entry:entries[fixture](target)};
      const order = (i+(target==='ios'?0:1))%2 ? ['rattle','metro'] : ['metro','rattle'];
      for (const tool of order) {
        const folder = fs.mkdtempSync(path.join(base,tool));
        const file = path.join(folder,'app.js');
        const data = sample[tool] = {};
        let original;
        for (const cache of ['empty','warm']) {
          const start = performance.now();
          execFileSync(process.execPath,[__filename,root,fixture,tool,target,folder],
            {env:{...process.env,NODE_ENV:'production'},timeout:180000,stdio:'inherit'});
          data[cache+'Ms'] = +(performance.now()-start).toFixed(2);
          const code = fs.readFileSync(file);
          const stats = JSON.parse(fs.readFileSync(path.join(folder,'stats.json')));
          if (tool==='rattle') assert.equal(stats.transformed===0,cache==='warm');
          if (original) assert.ok(original.equals(code),'Warm output changed');
          else {
            original = code;
            Object.assign(data,{bytes:code.length,assets:stats.assets,modules:stats.modules});
          }
        }
        if (!i) {
          data.gzip = gzipSync(original,{level:9}).length;
          execFileSync(hermesc,['-w','-emit-binary','-out',file+'.hbc',file]);
          data.hbc = fs.statSync(file+'.hbc').size;
          if (fixture!=='rocket') require('../scripts/check-registration.cjs')
            .checkRegistration(original.toString(),target,fixture==='rntester'?'RNTesterApp':'HelloWorld');
          else require('./check-locales.cjs').checkLocales(root,target,original.toString());
        }
        console.error(target,i,tool,JSON.stringify(data));
        fs.rmSync(folder,{recursive:true,force:true});
      }
      assert.equal(sample.rattle.assets,sample.metro.assets);
      report.samples.push(sample);
    }
    console.log(JSON.stringify(report,null,2));
  } finally { fs.rmSync(base,{recursive:true,force:true}); }
}
if (engine) build().catch(error=>{console.error(error);process.exitCode=1;});
else measure();
