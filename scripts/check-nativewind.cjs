'use strict';
// Compares the styles in the NativeWind bundles expo-smoke.sh built.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const parser = require('@babel/parser');
const {traverseFast} = require('@babel/types');

function styles(name) {
  const code = fs.readFileSync(path.join(process.argv[2],name),'utf8');
  let data;
  traverseFast(parser.parse(code),node=>{
    if (node.type!=='CallExpression') return;
    const callee = node.callee.type==='SequenceExpression' ? node.callee.expressions.at(-1) : node.callee;
    if (callee.type!=='MemberExpression' || callee.property.name!=='injectData' ||
        node.arguments[0].type!=='ObjectExpression') return;
    assert(!data,name+' has two stylesheets');
    data = vm.runInThisContext('('+code.slice(node.arguments[0].start,node.arguments[0].end)+')');
  });
  assert(data,name+' has no stylesheet');
  return data;
}

for (const platform of ['ios','android']) {
  const expected = styles(platform+'-styles-expo.js');
  const rules = Object.keys(expected.rules);
  assert(rules.length>30,'the reference has only '+rules.length+' rules');
  assert.deepStrictEqual(styles(platform+'-styles.js'),expected,platform);
  console.log(platform,rules.length,'NativeWind rules match');
}
