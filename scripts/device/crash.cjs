'use strict';
// Look up the crash from crash.js in the source map of the app's build:
// node scripts/device/crash.cjs APP MAP LOG
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createRequire} = require('node:module');
const {execFileSync} = require('node:child_process');

const [app,map,log] = process.argv.slice(2);
const stack = [...fs.readFileSync(log,'utf8').matchAll(/\[check\] crash (.*?)'?\r?$/gm)].map(line=>line[1]);
console.log(stack.join('\n'));
// React Native's own tool, so that nothing here depends on how we count.
const tool = createRequire(path.join(app,'package.json')).resolve('metro-symbolicate/package.json');
const result = execFileSync(process.execPath,[path.join(path.dirname(tool),'src/index.js'),map],{input:stack.join('\n'),encoding:'utf8'});
console.log(result);
const source = fs.readFileSync(path.join(__dirname,'crash.js'),'utf8').split('\n');
const lines = ['// here','// and here'].map(mark=>source.findIndex(line=>line.endsWith('; '+mark))+1);
assert.deepEqual([...result.matchAll(/crash\.js:(\d+)/g)].slice(0,2).map(frame=>+frame[1]),lines);
