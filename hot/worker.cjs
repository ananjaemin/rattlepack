'use strict';
const {Worker} = require('node:worker_threads');
const {named} = require('../graph/index.cjs');

// Loading Babel with a project's presets takes most of a second, so an edit
// cannot wait for a new worker. Plugins keep state between files. Requests
// therefore run one at a time, in order. A worker that a build is done with has
// everything loaded.
function transformWorker(options,used) {
  const inputs = new Set();
  let worker = used && watch(used), closed = false, tail = Promise.resolve();
  const start = ()=>watch(new Worker(require.resolve('../standalone/worker.cjs'),{workerData:options}));
  function watch(current) {
    const stopped = () => { if (worker===current) worker = null; };
    // It can also stop between two edits. The next one then starts another.
    return current.on('error',stopped).on('exit',stopped);
  }
  function request(message) {
    if (closed) throw Error('The transform worker stopped');
    worker ??= start();
    const current = worker;
    return new Promise((resolve,reject)=>{
      const finish = (error,data) => {
        current.off('message',done).off('error',finish).off('exit',exit);
        if (error) reject(error);
        else resolve(data);
      };
      const done = data => finish(null,data);
      const exit = () => finish(Error('The transform worker stopped'));
      current.on('message',done).on('error',finish).on('exit',exit);
      current.postMessage(message);
    });
  }
  return {
    inputs,
    transform(path,source,sourcemap=false) {
      const result = tail.then(()=>request({path,source,sourcemap,incremental:true})).then(data=>{
        for (const file of data.inputs ?? []) inputs.add(file);
        if (data.error) throw Error(named(path,data.error));
        return data.output;
      });
      tail = result.catch(()=>{});
      return result;
    },
    close:async () => { closed = true; await worker?.terminate(); },
  };
}
module.exports = {transformWorker};
