'use strict';
const path = require('node:path');
const {createRequire} = require('node:module');
const {packageDir} = require('../bundle/packages.cjs');

const paths = /^\/(open-debugger|debugger-frontend|json|inspector)(\/|$)/;

// The project's version of React Native brings the debugger that fits it. It
// is loaded for the first app that connects.
function createDevTools(root) {
  let loaded;
  return port => {
    if (loaded !== undefined) return loaded;
    const log = level => (message,...values) => console[level]('[Rattlepack] '+message,...values);
    try {
      const owner = packageDir(root,'@react-native/community-cli-plugin');
      const {createDevMiddleware} = createRequire(path.join(owner,'package.json'))('@react-native/dev-middleware');
      loaded = createDevMiddleware({serverBaseUrl:'http://localhost:'+port,
        logger:{info:log('log'),warn:log('warn'),error:log('error')}});
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') log('warn')('Cannot load React Native DevTools: '+error.message);
      loaded = null;
    }
    return loaded;
  };
}

module.exports = {createDevTools,paths};
