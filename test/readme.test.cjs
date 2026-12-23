'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const files = ['README.md','README.zh-CN.md','README.ja.md','README.ko.md'];

test('localized READMEs use the same examples, links, release and production sizes',()=>{
  const expected = [];
  const {platforms} = require('../bench/full-app.json');
  for (const {metro,standalone} of Object.values(platforms)) {
    for (const key of ['bytes','hbc','compact']) {
      assert.ok(standalone[key]<metro[key]);
      expected.push([metro[key],standalone[key],+(100*(1-standalone[key]/metro[key])).toFixed(1)]);
    }
  }
  let examples;
  for (const file of files) {
    const text = fs.readFileSync(path.join(root,file),'utf8');
    assert.ok(text.includes(require('../package.json').version),file);
    for (const other of files) if (other !== file) assert.ok(text.includes('href="'+other+'"'),file);
    const snippets = text.match(/```sh\n[\s\S]*?```/g);
    examples ??= snippets;
    assert.deepEqual(snippets,examples,file);
    const values = [...text.replaceAll(',','').matchAll(/\| ([\d.]+) \| ([\d.]+) \| −([\d.]+)%/g)].map(m=>[+m[1],+m[2],+m[3]]);
    assert.deepEqual(values,expected,file);
    for (const [,url] of text.matchAll(/(?:\]\(|src=")([^)"]+)/g)) {
      if (!url.startsWith('#') && !url.startsWith('https://'))
        assert.ok(fs.existsSync(path.join(root,url.split('#')[0])),file+' '+url);
    }
  }
});

test('README watch tables and chart match the recorded benchmark runs',()=>{
  const {runs} = require('../bench/watch/compare/compare.json');
  const {summary} = require('../bench/watch/compare/summary.cjs');
  const {chart,ms} = require('../bench/watch/compare/readme-chart.cjs');
  assert.equal(fs.readFileSync(path.join(root,'docs/benchmark.svg'),'utf8'),chart(runs));
  const data = summary(runs);
  for (const file of files) {
    const text = fs.readFileSync(path.join(root,file),'utf8');
    for (const kind of ['content','first','remove','readd']) {
      const [rp,metro,repack] = ['rp','metro','repack'].map(key=>data[key][kind].median);
      const ratio = (metro/rp).toFixed(metro/rp<10?1:0);
      assert.ok(text.includes(`| **${ms(rp)}** | ${ms(metro)} | ${ms(repack)} | ${ratio}× |`),file+' '+kind);
    }
  }
});

test('README and report tables and charts match the recorded builds of real apps',()=>{
  const results = require('../bench/apps/results.json');
  const {samples} = results;
  const {chart,charts} = require('../bench/apps/charts.cjs');
  for (const file of Object.keys(charts))
    assert.equal(fs.readFileSync(path.join(root,'docs',file),'utf8'),chart(results,file));
  const {report,cells} = require('../bench/apps/summary.cjs');
  assert.ok(fs.readFileSync(path.join(root,'bench/apps/README.md'),'utf8').includes(report(samples)));
  for (const file of files) {
    const text = fs.readFileSync(path.join(root,file),'utf8');
    for (const app of ['template','expo','rocket']) for (const row of ['cold','edited','devWarm','update'])
      assert.ok(text.includes(`| ${cells(samples,app,row)} |`),file+' '+app+' '+row);
  }
});

test('Babel benchmark reports measured medians and unchanged snapshot replays',()=>{
  const {platforms} = require('../bench/babel-speed.json');
  const report = fs.readFileSync(path.join(root,'bench/babel-speed.md'),'utf8');
  for (const {metro,rattle} of Object.values(platforms)) {
    for (const engine of [metro,rattle]) {
      assert.equal(engine.warm.length,3);
      assert.equal(engine.median,[...engine.warm].sort((a,b)=>a-b)[1]);
      assert.equal(engine.builds.length,4);
      for (const build of engine.builds) assert.equal(build.assets,metro.builds[0].assets);
      for (const time of [engine.empty,engine.median])
        assert.ok(report.includes(time.toLocaleString('en-US',{minimumFractionDigits:2})));
    }
    assert.ok(rattle.builds[0].transformed>0);
    for (const build of rattle.builds.slice(1)) {
      assert.equal(build.transformed,0);
      assert.equal(build.replay,true);
      assert.equal(build.modules,rattle.builds[0].modules);
    }
  }
});
