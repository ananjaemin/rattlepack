const {parseArgs} = require('node:util');
const {buildGraph} = require('./index.cjs');

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    workers: {type: 'string'}, platform: {type: 'string'}, changed: {type: 'string', multiple: true},
  }});
  if (positionals.length !== 1) throw new Error('Usage: rattlepack graph ENTRY [--platform ios] [--workers 4] [--changed FILE]');
  if (values.workers !== undefined) values.workers = Number(values.workers);
  console.log(JSON.stringify(await buildGraph(positionals[0], values)));
}

main().catch(error => {console.error(error.message); process.exitCode = 1;});
