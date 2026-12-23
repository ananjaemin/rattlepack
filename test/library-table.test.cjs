'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {table,current,packages} = require('../scripts/compare/table.cjs');
const folder = path.resolve(__dirname,'../scripts/compare/libraries');

test('the compatibility table covers every screen at the versions that are compared',()=>{
  const screens = fs.readdirSync(folder).filter(file=>file.endsWith('.js')).map(file=>path.basename(file,'.js'));
  for (const name of screens) assert.ok(packages(name).length,name);
  const rows = current().split('\n');
  // The results come from the comparison. The rest has to follow the screens.
  const results = screens.map(name=>{
    const row = rows.find(line=>line.includes(`[${name}](`));
    assert.ok(row,name+' is missing. Run npm run compare -- --libraries');
    return {name,babel:row.includes('`--babel`'),different:row.match(/Differs: ([^|]+) \|/)?.[1].split(', ') ?? []};
  });
  assert.equal(current(),table(results));
});
