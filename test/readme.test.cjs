'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const files = ['README.md','README.zh-CN.md','README.ja.md','README.ko.md'];

test('localized READMEs use the same examples, links, release and production sizes',()=>{
  const expected = [];
  for (const fixture of ['rntester','rocket','template']) {
    const {samples} = require('../bench/production-'+fixture+'.json');
    for (const platform of ['ios','android']) {
      const group = samples.filter(row=>row.platform===platform);
      assert.equal(group.length,3);
      const {metro,rattle} = group[0];
      assert.ok(rattle.bytes<metro.bytes);
      for (const row of group) {
        assert.equal(row.metro.bytes,metro.bytes);
        assert.equal(row.rattle.bytes,rattle.bytes);
        assert.equal(row.metro.assets,row.rattle.assets);
      }
      expected.push([metro.bytes,rattle.bytes,+(100*(1-rattle.bytes/metro.bytes)).toFixed(1)]);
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
    const values = [...text.matchAll(/\| ([\d.]+) \| ([\d.]+) \| −([\d.]+)%/g)].map(m=>[+m[1],+m[2],+m[3]]);
    assert.deepEqual(values,expected,file);
    for (const [,url] of text.matchAll(/(?:\]\(|src=")([^)"]+)/g)) {
      if (!url.startsWith('#') && !url.startsWith('https://'))
        assert.ok(fs.existsSync(path.join(root,url)),file+' '+url);
    }
  }
});
