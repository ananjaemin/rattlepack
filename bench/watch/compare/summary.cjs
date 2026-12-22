'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const kinds = ['content', 'first', 'remove', 'readd'];
const median = (values) => {
  const sorted = [...values].sort((a,b)=>a-b);
  const mid = sorted.length >> 1;
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2;
};
function summary(runs) {
  const report = {};
  for (const [name, rounds] of Object.entries(runs)) {
    assert.ok(rounds.length===5 || rounds.length===10);
    const times = {};
    for (const kind of kinds) {
      const values = rounds.map(round=>{
        const edits = round.filter(e=>e.kind===kind).map(e=>e.ms ?? e.elapsed);
        assert.equal(edits.length,kind==='content'?5:1);
        assert.ok(edits.every(ms=>Number.isFinite(ms) && ms>0));
        return median(edits);
      });
      times[kind]={median:median(values),values};
    }
    report[name]=times;
  }
  // Different compiler versions can legitimately produce different bytes.
  // Check every repeat against the same engine and test clean builds separately.
  for(const rounds of [runs.rp,...(runs.old?[runs.old]:[])]){
    const digest = edit=>{
      assert.match(edit.hash,/^[a-f0-9]{64}$/);
      return edit.hash;
    };
    for(const round of rounds) assert.deepEqual(round.map(digest),rounds[0].map(digest));
  }
  return report;
}
if (require.main===module) {
  const dir = process.argv[2];
  const runs = {};
  const current = fs.existsSync(path.join(dir,'compare'));
  for (const name of current ? ['rp','metro','repack'] : ['old','rp','metro','repack']) {
    runs[name]=Array.from({length:current?10:5},(_,i)=>JSON.parse(fs.readFileSync(path.join(dir,name+(i+1)+'.json'))));
  }
  console.log(JSON.stringify({summary:summary(runs),runs},null,2));
}
module.exports = {summary};
