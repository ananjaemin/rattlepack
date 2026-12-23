'use strict';
const threads = require('node:worker_threads');

// A worker that starts before the options of the build are known. It loads what
// every build needs until they arrive with the first message.
for (const name of ['../transform/engine.cjs','./dual.cjs','./vendor.cjs','./compact.cjs','../transform/calls.cjs',
  '../bundle/sources.cjs','flow-parser','@babel/parser','@babel/types','@babel/generator']) require(name);
threads.parentPort.once('message',options=>{
  threads.workerData = options;
  require('./worker.cjs');
});
