'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {verify} = require('./full-app.cjs');
const [project,workspace,engine,platform,child] = process.argv.slice(2);
const root = fs.realpathSync(project);
const dir = path.resolve(workspace,platform+'-'+engine);
const js = path.join(dir,'app.js');
const cacheDir = path.join(dir,'cache');
const stats = path.join(dir,'stats.json');

async function run() {
  process.chdir(root);
  const opts = {entry:'index.js',platform,dev:false,minify:true,assets:true,sourceMap:false};
  let result;
  if (engine==='metro') {
    const app = createRequire(path.join(root,'package.json'));
    const metro = app('metro');
    const config = await metro.loadConfig({cwd:root,maxWorkers:3});
    config.resolver.useWatchman = false;
    config.reporter = {update(){}};
    config.cacheStores = [new (app('metro-cache').FileStore)({root:cacheDir})];
    config.fileMapCacheDirectory = cacheDir;
    result = await metro.runBuild(config,opts);
  } else {
    result = await require('../bundle/index.cjs').bundle({...opts,root,workers:3,cacheDir,
      worklets:true,polyfills:['expo/virtual/streams.js']});
  }
  fs.writeFileSync(js,result.code);
  fs.writeFileSync(stats,JSON.stringify({assets:result.assets.length,modules:result.modules,
    transformed:result.transformed,replay:!!result.timings?.replay}));
}

function measure() {
  fs.mkdirSync(dir);
  const times = [];
  let first;
  const builds = [];
  for (let i=0;i<4;i++) {
    const start = performance.now();
    execFileSync(process.execPath,[__filename,root,workspace,engine,platform,'child'],
      {env:{...process.env,NODE_ENV:'production'},stdio:'inherit',timeout:600000});
    times.push(+(performance.now()-start).toFixed(2));
    const data = JSON.parse(fs.readFileSync(stats,'utf8'));
    const code = fs.readFileSync(js);
    if (!i) {
      first = code;
      verify(code.toString(),platform);
    } else assert.ok(code.equals(first),'warm output changed');
    if (engine==='rattle') assert.equal(data.transformed===0,i>0);
    builds.push(data);
    console.error(engine,platform,i,times[i],data);
  }
  console.log(JSON.stringify({engine,platform,bytes:first.length,times,builds},null,2));
}
if (child) run().catch(error=>{console.error(error);process.exitCode=1;});
else measure();
