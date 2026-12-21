'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const assert = require('node:assert/strict');
const worker = require('../transform/worker.cjs');

async function main() {
  const root = fs.realpathSync(process.argv[2]);
  process.chdir(root);
  const app = createRequire(path.join(root,'package.json'));
  const config = await app('metro').loadConfig({cwd:root});
  const metro = app(config.transformerPath);
  const custom = {...config.transformer,rattleFallback:app.resolve(config.transformerPath)};
  const original = fs.readFileSync('App.tsx','utf8');
  assert.ok(original.includes('templateFileName="App.tsx"'));
  const report = {node:process.version,cpu:require('node:os').cpus()[0].model,
    metro:app('metro/package.json').version,rn:app('react-native/package.json').version};
  for (const dev of [true,false]) {
    const opts = {type:'module',platform:'ios',dev,minify:!dev,inlineRequires:false,
      experimentalImportSupport:false,unstable_transformProfile:'default',customTransformOptions:{}};
    const samples = [];
    for (let i=-2;i<20;i++) {
      const marker = 'RATTLE_EDIT_'+i+'_END';
      const data = Buffer.from(original.replace('App.tsx"',marker+'"'));
      const pair = {};
      for (const reference of i%2 ? [true,false] : [false,true]) {
        const engine = reference ? metro : worker;
        const settings = reference ? config.transformer : custom;
        const start = performance.now();
        const result = await engine.transform(settings,root,'App.tsx',data,opts);
        pair[reference ? 'metro' : 'rattlepack'] = +(performance.now()-start).toFixed(3);
        const js = result.output[0].data;
        assert.ok(js.code.includes(marker) && js.map);
        assert.equal(!!js.rattle,!reference);
        for (const request of ['react-native','react-native-safe-area-context','@react-native/new-app-screen']) {
          assert.ok(result.dependencies.some(dep=>dep.name===request));
        }
      }
      if (i>=0) samples.push(pair);
    }
    const median = key => {
      const values = samples.map(s=>s[key]).sort((a,b)=>a-b);
      return +((values[9]+values[10])/2).toFixed(3);
    };
    report[dev?'dev':'minified'] = {metroMs:median('metro'),rattlepackMs:median('rattlepack'),samples};
  }
  console.log(JSON.stringify(report,null,2));
}
main().catch(error=>{console.error(error);process.exitCode=1;});
