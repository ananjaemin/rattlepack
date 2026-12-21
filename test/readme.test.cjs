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
        assert.ok(fs.existsSync(path.join(root,url)),file+' '+url);
    }
  }
});
