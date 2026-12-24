'use strict';
// Saves a component of a running app and waits for the frame that shows it.
//
//   hmr.cjs LABEL LOG OUT NAME   adds the times under NAME to the JSON file OUT
const fs = require('node:fs');
const {setTimeout:sleep} = require('node:timers/promises');

const [file,log,out,name] = process.argv.slice(2);
const SAVES = 21;

async function shown(word) {
  const line = new RegExp('\\[check\\] shown '+word+' at (\\d+)');
  for (let i=0; i<600; i++) {
    const found = line.exec(fs.readFileSync(log,'utf8'));
    if (found) return +found[1];
    await sleep(50);
  }
  throw Error('The app never showed '+word);
}

async function main() {
  const source = fs.readFileSync(file,'utf8');
  const results = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out,'utf8')) : {};
  const times = [];
  await shown('word 0');
  for (let i=1; i<=SAVES; i++) {
    // Neither in step with the screen nor with a timer of the server.
    await sleep(700+Math.random()*300);
    fs.writeFileSync(file+'.next',source.replace('word 0','word '+i));
    const saved = Date.now();
    fs.renameSync(file+'.next',file);
    times.push(await shown('word '+i)-saved);
  }
  fs.writeFileSync(file,source);
  results[name] = [...results[name] ?? [],times];
  fs.writeFileSync(out,JSON.stringify(results,null,2)+'\n');
  const later = times.slice(1).sort((a,b)=>a-b);
  console.log(name+': first save '+times[0]+' ms, then '+(later[9]+later[10])/2+' ms ('+later[0]+'–'+later.at(-1)+')');
}

main().catch(error=>{ console.error(error); process.exitCode = 1; });
