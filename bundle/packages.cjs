'use strict';
const path = require('node:path');
const {createRequire} = require('node:module');

// pnpm and Yarn's pnpm linker let a package load only what it declares. Look
// up tools the app does not declare itself through the packages that do.
const owners = {
  '@react-native/js-polyfills':['react-native','@react-native/metro-config',null],
  'hermes-compiler':['react-native',null],
  metro:[null,'@react-native/metro-config','@react-native/community-cli-plugin','react-native'],
  '@react-native/community-cli-plugin':[null,'react-native'],
};

function packageDir(root,name) {
  const app = createRequire(path.join(root,'package.json'));
  let missing;
  for (const owner of owners[name]) {
    try {
      const from = owner ? createRequire(app.resolve(owner+'/package.json')) : app;
      return path.dirname(from.resolve(name+'/package.json'));
    } catch (error) {
      if (error.code!=='MODULE_NOT_FOUND') throw error;
      missing = error;
    }
  }
  throw Object.assign(Error(`Cannot find ${name}. Install the dependencies of the app, or add ${name} to them.`,
    {cause:missing}),{code:'MODULE_NOT_FOUND'});
}
module.exports = {packageDir};
