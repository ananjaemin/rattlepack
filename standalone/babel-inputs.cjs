'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Only installed in the private, short-lived Babel worker. Record data files
// read synchronously by project plugins as well as their CommonJS dependencies.
function track() {
  const files = new Set();
  const read = fs.readFileSync;
  fs.readFileSync = function(file,...args) {
    if (typeof file==='string') files.add(path.resolve(file));
    return read.call(this,file,...args);
  };
  const known = new Set();
  return ()=>{
    const added = [];
    for (const file of [...files,...Object.keys(require.cache)]) {
      if (!known.has(file)) added.push(file);
      known.add(file);
    }
    files.clear();
    return added;
  };
}

function configFiles(root,inputs) {
  for (const name of ['package.json','tsconfig.json','jsconfig.json','package-lock.json',
    'yarn.lock','pnpm-lock.yaml','bun.lock','bun.lockb','.babelignore','.babelrc','.env'])
    inputs.add(path.join(root,name));
  for (const ext of ['js','cjs','mjs','json','ts','cts','mts']) {
    inputs.add(path.join(root,'babel.config.'+ext));
    inputs.add(path.join(root,'.babelrc.'+ext));
  }
  for (const file of (process.env.RATTLEPACK_BABEL_INPUTS || '').split(path.delimiter))
    if (file) inputs.add(path.resolve(root,file));
}
// Even an absent file is an input: adding a nearer .babelrc changes the
// configuration for that subtree without changing any source file.
function nestedConfigs(root,entries,inputs) {
  const seen = new Set();
  for (const file of entries.keys()) {
    if (!file.startsWith(root+path.sep) || file.includes('/node_modules/')) continue;
    for (let dir=path.dirname(file);dir!==root && !seen.has(dir);dir=path.dirname(dir)) {
      seen.add(dir);
      for (const name of ['package.json','.babelignore','.babelrc','.babelrc.js','.babelrc.cjs',
        '.babelrc.mjs','.babelrc.json','.babelrc.ts','.babelrc.cts','.babelrc.mts'])
        inputs.add(path.join(dir,name));
    }
  }
}
module.exports = {track,configFiles,nestedConfigs};
