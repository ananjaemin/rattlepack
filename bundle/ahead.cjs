'use strict';
const fs = require('node:fs');

// React Native's CLI takes a while from loading our commands to running one.
// commands.cjs starts this process at once with `--ahead WORKERS`, and sends the
// arguments when it has them. If it never does, nothing keeps this process.
function ahead(main) {
  const [,,flag,count] = process.argv;
  if (flag!=='--ahead') return main();
  require('../standalone/index.cjs');
  // A build with a cache has little to transform, and mostly no use for a worker.
  const cached = require('../standalone/cache.cjs').cached(fs.realpathSync('.'));
  require('../standalone/workers.cjs').prepare(cached ? 1 : Number(count));
  process.once('message',args=>{
    process.disconnect();
    process.argv.splice(2,2,...args);
    main();
  });
}
module.exports = {ahead};
