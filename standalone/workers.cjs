'use strict';
const {Worker} = require('node:worker_threads');

// Workers mostly make objects that they drop after a file. V8 would let each of
// them collect over 100 MB of these before it cleans up, without being faster.
const resourceLimits = {maxYoungGenerationSizeMb:48};
const spares = [];

// Starts workers for a build whose options are not known yet.
function prepare(count) {
  while (spares.length<count) {
    const worker = new Worker(require.resolve('./spare.cjs'),{resourceLimits});
    // One that no build takes must not keep the process.
    worker.unref();
    worker.once('error',()=>spares.splice(spares.indexOf(worker),1));
    spares.push(worker);
  }
}

function start(options) {
  const worker = spares.pop();
  if (!worker) return new Worker(require.resolve('./worker.cjs'),{workerData:options,resourceLimits});
  worker.removeAllListeners('error');
  worker.ref();
  worker.postMessage(options);
  return worker;
}

const stop = workers => Promise.all(workers.splice(0).map(worker=>worker.terminate()));
module.exports = {prepare,start,stop,drop:()=>stop(spares)};
