'use strict';

const esbuild = require('esbuild');
const {decode} = require('@jridgewell/sourcemap-codec');
const {extract} = require('../graph/extract.cjs');

// Preserve import vs require for conditional exports even after CJS lowering.
async function compile(source, filename, {dev = false, minify = false} = {}) {
  if (!/\.[jt]sx?$/.test(filename) || /(^|[/\\])node_modules[/\\]/.test(filename) ||
      /@flow\b|\brequire\s*\.\s*(context|resolve)|\bimport\s*\(/.test(source)) return null;
  const modes = new Map();
  for (const edge of extract(source, filename)) {
    if (edge.async || (modes.has(edge.request) && modes.get(edge.request) !== edge.mode)) return null;
    modes.set(edge.request, edge.mode);
  }
  const loader = filename.endsWith('.tsx') ? 'tsx' : filename.endsWith('.ts') ? 'ts' : 'jsx';
  const result = await esbuild.transform(source, {
    sourcefile: filename, loader, format:'cjs', target:'es2018', jsx:'automatic',
    minify, keepNames:dev, charset:'utf8', sourcemap:'external', sourcesContent:false,
    define:{__DEV__:String(dev), 'process.env.NODE_ENV':JSON.stringify(dev ? 'development' : 'production')},
  });
  const names = [...new Set(extract(result.code, 'output.js').map(edge => edge.request))];
  const dependencies = names.map(name => {
    const isESMImport = modes.get(name) === 'import';
    return {name, data:{key:JSON.stringify([name,isESMImport]), asyncType:null, isESMImport, locs:[]}};
  });
  // Keep generated locations intact. The adapter translates specifiers into
  // Metro's numeric dependency slots without editing the transformed body.
  const dispatch = names.map((name,i) =>
    'case ' + JSON.stringify(name) + ':return load(ids[' + i + ']);').join('');
  const prefix = '__d(function(global,load,_default,_all,module,exports,ids){' +
    'function require(name){switch(name){' + dispatch +
    'default:throw Error("Unknown dependency "+name)}}' +
    '(function(require,module,exports){\n';
  const code = prefix + result.code + '\n})(require,module,exports);\n});';
  return {code, dependencies, sourcemap:JSON.parse(result.map)};
}

module.exports = {compile, decode};
