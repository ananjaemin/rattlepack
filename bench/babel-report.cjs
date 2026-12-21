'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const dir = path.resolve(process.argv[2]);
const app = createRequire(path.join(dir,'rocket/package.json'));
const report = {node:process.version,cpu:require('node:os').cpus()[0].model,
  revision:require('./full-app.json').revision,rn:app('react-native/package.json').version,
  metro:app('metro/package.json').version,workers:3,platforms:{}};
for (const platform of ['ios','android']) {
  const row = report.platforms[platform] = {};
  for (const engine of ['metro','rattle']) {
    const data = JSON.parse(fs.readFileSync(path.join(dir,engine+'-'+platform+'.json'),'utf8'));
    assert.equal(data.engine,engine);
    assert.equal(data.platform,platform);
    const [empty,...warm] = data.times;
    assert.equal(warm.length,3);
    const median = [...warm].sort((a,b)=>a-b)[1];
    row[engine] = {empty,warm,median,bytes:data.bytes,builds:data.builds};
  }
  assert.equal(row.metro.builds[0].assets,row.rattle.builds[0].assets);
}
console.log(JSON.stringify(report,null,2));
