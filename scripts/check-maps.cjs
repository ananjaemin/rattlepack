'use strict';
// Compare the bytecode map we compose with the one from React Native's compose-source-maps.js:
// node scripts/check-maps.cjs DIR, with main.map, main.hbc.map and composed.map in DIR.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {decode} = require('@jridgewell/sourcemap-codec');
const {compose} = require('../bundle/compose.cjs');

const read = name=>fs.readFileSync(path.join(process.argv[2],name),'utf8');

// Positions with the names of their sources, as the tools can number them differently.
function positions({sources,names,sourcesContent=[],mappings}) {
  const content = new Map(sources.map((name,i)=>[name,sourcesContent[i] ?? null]));
  return {content,lines:decode(mappings).map(line=>line.map(([column,source,row,start,name])=>
    source===undefined ? [column] : [column,sources[source],row,start,names[name]]))};
}
const ours = positions(JSON.parse(compose(read('main.map'),read('main.hbc.map'))));
const theirs = positions(JSON.parse(read('composed.map')));
if (!ours.lines.at(-1).length) ours.lines.pop();
assert.equal(ours.lines.length,theirs.lines.length);
// All of bytecode is one line. Compare segments, as a diff of two long lines takes minutes.
for (const [i,line] of ours.lines.entries()) {
  assert.equal(line.length,theirs.lines[i].length);
  for (const [j,segment] of line.entries()) assert.deepEqual(segment,theirs.lines[i][j]);
}
for (const [name,text] of ours.content) assert.equal(text,theirs.content.get(name) ?? null,name);
const mapped = ours.lines.flat().filter(segment=>segment.length>1).length;
assert(mapped>1000);
console.log(JSON.stringify({mapped,sources:ours.content.size}));
