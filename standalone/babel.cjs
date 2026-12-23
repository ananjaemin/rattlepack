'use strict';
const path = require('node:path');
const {createRequire} = require('node:module');
const swc = require('@swc/core');
const {wrap} = require('../transform/engine.cjs');
const {es2020,commonjs,compress} = require('../transform/target.cjs');
const {TAG,references,text} = require('./dual.cjs');
const {check} = require('../transform/calls.cjs');
const {inlinePlatform} = require('../transform/platform.cjs');
const {parseFlow} = require('../transform/flow.cjs');
const {shortcut} = require('./shortcut.cjs');

// The plugin has to match the runtime that React Native loads.
function refreshPlugin(app) {
  try { return createRequire(app.resolve('react-native/package.json')).resolve('react-refresh/babel'); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
}

function configure(filename,{root,dev,platform,sourcemap,expo}) {
  const app = createRequire(path.join(root,'package.json'));
  const babel = expo ? require(expo.babel) : app('@babel/core');
  const dependency = filename.includes('node_modules');
  const config = {filename,cwd:root,root,envName:dev?'development':'production',
    caller:{name:'metro',bundler:'metro',platform,inlinePlatform:true},
    sourceType:'unambiguous',sourceMaps:sourcemap,compact:true,comments:false,cloneInputAst:false};
  if (expo) {
    // Expo's preset decides from this what to apply, also React Refresh.
    config.caller = {...expo.caller,isNodeModule:dependency,metroSourceType:expo.scripts.includes(filename) ? 'script' : 'module'};
    Object.assign(config,{babelrcRoots:root,babelrc:!dependency},
      expo.extend ? {extends:expo.extend} : {presets:[expo.preset]});
  } else {
    // As Metro does. The project's own plugins and presets come from its config.
    const refresh = dev && !dependency && refreshPlugin(app);
    if (refresh) config.plugins = [refresh];
  }
  return {babel,config};
}

const versions = new Map();
function workletsVersion(root) {
  if (!versions.has(root)) {
    let version;
    try { version = createRequire(path.join(root,'package.json'))('react-native-worklets/package.json').version; } catch {}
    versions.set(root,version);
  }
  return versions.get(root);
}

// Runs only the plugins that do something in this file and leaves the rest to
// SWC, or returns null when the file needs all of them.
function reduce(source,filename,options) {
  const {babel,config} = configure(filename,options);
  const resolved = babel.loadOptions(config);
  const plain = shortcut(resolved,source,filename,{dev:options.dev,dependency:/[/\\]node_modules[/\\]/.test(filename),
    workletsVersion:()=>workletsVersion(options.root)});
  if (!plain) return null;
  // As below, where Expo's preset does this itself.
  if (!options.expo) plain.platform.origin = true;
  // No module can load before a script, so it brings its helpers along.
  plain.helpers = !options.expo?.scripts.includes(filename);
  // Printing drops the pragma.
  plain.flow = !plain.erased && (!options.expo || source.includes(' @flow'));
  if (!plain.plugins.length) return {source,plain};
  const ast = parse(babel,source,filename,resolved,options);
  const output = babel.transformFromAstSync(ast,source,{...resolved,plugins:plain.plugins});
  if (output.metadata?.expoDomComponentReference) throw Error(DOM);
  return {source:output.code,map:output.map,plain};
}

const DOM = "DOM components ('use dom') are not supported";
function parse(babel,source,filename,config,{expo}) {
  if (/\.[cm]?tsx?$/.test(filename) || expo && !source.includes(' @flow')) return babel.parseSync(source,config);
  return parseFlow(source,filename);
}

function transform(source,filename,options) {
  const {dev,platform,minify,sourcemap,compact,expo} = options;
  const {babel,config} = configure(filename,options);
  const ast = parse(babel,source,filename,config,options);
  const modes = new Map();
  const {imports,requires} = references(ast.program);
  for (const node of imports) {
    const request = text(node);
    const name = requires.has(request) ? request+TAG : request;
    modes.set(name,'import');
    if (name===request && node.type!=='TemplateLiteral') continue;
    // SWC only follows a plain string in a dynamic import.
    node.type = 'StringLiteral';
    node.value = name;
    delete node.extra;
  }
  const output = babel.transformFromAstSync(ast,source,config);
  if (!output) throw Error('Babel ignored a required module');
  if (output.metadata?.expoDomComponentReference) throw Error(DOM);
  // Expo's preset does this itself, and only for production.
  const code = expo ? output.code : inlinePlatform(output.code,filename.replace(/\.[^.]*$/,'.js'),platform);
  const result = swc.transformSync(code,{filename,configFile:false,swcrc:false,
    sourceMaps:sourcemap,inputSourceMap:output.map ? JSON.stringify(output.map) : false,
    module:commonjs,minify,env:es2020,jsc:{parser:{syntax:'ecmascript',jsx:true},
      transform:{optimizer:{simplify:!dev && !minify,globals:{vars:{__DEV__:String(dev),
        'process.env.NODE_ENV':JSON.stringify(dev?'development':'production')}}}},
      minify:minify?{compress,mangle:true}:undefined}});
  check(result.code,source,filename);
  return wrap(result.code,modes,result.map ? JSON.parse(result.map) : undefined,false,compact);
}

// Loads the project's plugins before there is a file to transform. What goes
// wrong here goes wrong again for a file, which then reports it.
function warm(filename,options) {
  try {
    const {babel,config} = configure(filename,options);
    babel.loadOptions(config);
  } catch {}
}
module.exports = {transform,reduce,warm};
