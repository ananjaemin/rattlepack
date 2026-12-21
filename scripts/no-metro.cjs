'use strict';
// Test preload inherited by transform workers. Fail even if the template
// happens to have Metro installed as a transitive development dependency.
const Module = require('node:module');
const load = Module._load;
Module._load = function(request,...args) {
  if (/(?:^|\/node_modules\/)(?:@react-native\/)?metro(?:-[^/]+)?(?:\/|$)/.test(request) ||
      /(?:^|\/)metro\.config\.[cm]?js$/.test(request))
    throw Error('Standalone build tried to load '+request);
  return load.call(this,request,...args);
};
