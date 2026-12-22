const { parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const { extract } = require('./extract.cjs');

// Initialise the Hermes WASM parser while waiting for the first module.
extract('', 'warmup.js');

parentPort.on('message', ({path, retain}) => {
  try {
    const source = fs.readFileSync(path, 'utf8');
    // require.resolveWeak() only asks for an ID, so it is not an edge here.
    const dependencies = extract(source, path).filter(edge => !edge.weak);
    parentPort.postMessage({path, dependencies, source: retain ? source : undefined});
  } catch (error) {
    parentPort.postMessage({path, error: error.message});
  }
});
