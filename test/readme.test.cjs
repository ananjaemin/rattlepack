'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const files = ['README.md','README.zh-CN.md','README.ja.md','README.ko.md'];

test('localized READMEs use the same examples, links, release and benchmark medians',()=>{
  const {samples} = require('../bench/startup.json');
  const expected = [];
  for (const platform of ['ios','android']) for (const mode of ['dev','release']) {
    const group = samples.filter(row=>row.platform===platform && row.mode===mode);
    assert.equal(group.length,3);
    for (const cache of ['empty','warm']) expected.push(['metro','rattle'].map(engine=>
      group.map(row=>row[engine][cache].ms).sort((a,b)=>a-b)[1]));
  }
  let examples;
  for (const file of files) {
    const text = fs.readFileSync(path.join(root,file),'utf8');
    assert.ok(text.includes(require('../package.json').version),file);
    for (const other of files) if (other !== file) assert.ok(text.includes('href="'+other+'"'),file);
    const snippets = text.match(/```sh\n[\s\S]*?```/g);
    examples ??= snippets;
    assert.deepEqual(snippets,examples,file);
    const values = [...text.matchAll(/\| ([\d.]+) \| ([\d.]+) \|/g)].map(m=>[+m[1],+m[2]]);
    assert.deepEqual(values,expected,file);
    for (const [,url] of text.matchAll(/(?:\]\(|src=")([^)"]+)/g)) {
      if (!url.startsWith('#') && !url.startsWith('https://'))
        assert.ok(fs.existsSync(path.join(root,url)),file+' '+url);
    }
  }
});
