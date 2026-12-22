'use strict';
const path = require('node:path');
const {createRequire} = require('node:module');
const swc = require('@swc/core');
const {wrap} = require('../transform/engine.cjs');
const {es2020,commonjs,compress} = require('../transform/target.cjs');
const {TAG,references,text} = require('./dual.cjs');
const {check} = require('../transform/calls.cjs');
const {inlinePlatform} = require('../transform/platform.cjs');

// The plugin has to match the runtime that React Native loads.
function refreshPlugin(app) {
  try { return createRequire(app.resolve('react-native/package.json')).resolve('react-refresh/babel'); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return null; throw error; }
}

// Babel and Hermes put the position behind the message, and count columns from
// zero. Every other error starts with file:line:column, which editors link.
function located(error,filename) {
  if (!error.loc) return error;
  const {line,column} = error.loc;
  error.message = filename+':'+line+':'+(column+1)+' '+
    error.message.replace(filename+': ','').replace(' ('+line+':'+column+')','');
  return error;
}

function transform(source,filename,options) {
  try { return compile(source,filename,options); }
  catch (error) { throw located(error,filename); }
}

function compile(source,filename,options) {
  const {root,dev,platform,minify,sourcemap,compact} = options;
  const app = createRequire(path.join(root,'package.json'));
  const babel = app('@babel/core');
  const config = {filename,cwd:root,root,envName:dev?'development':'production',
    caller:{name:'metro',bundler:'metro',platform,inlinePlatform:true},
    sourceType:'unambiguous',sourceMaps:sourcemap,compact:true,comments:false,cloneInputAst:false};
  // As Metro does. The project's own plugins and presets come from its config.
  const refresh = dev && !filename.includes('node_modules') && refreshPlugin(app);
  if (refresh) config.plugins = [refresh];
  const ast = /\.[cm]?tsx?$/.test(filename) ? babel.parseSync(source,config) :
    require('hermes-parser').parse(source,{sourceFilename:filename,babel:true,flow:'all'});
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
  const result = swc.transformSync(inlinePlatform(output.code,filename.replace(/\.[^.]*$/,'.js'),platform),{filename,configFile:false,swcrc:false,
    sourceMaps:sourcemap,inputSourceMap:output.map ? JSON.stringify(output.map) : false,
    module:commonjs,minify,env:es2020,jsc:{parser:{syntax:'ecmascript',jsx:true},
      transform:{optimizer:{simplify:!dev && !minify,globals:{vars:{__DEV__:String(dev),
        'process.env.NODE_ENV':JSON.stringify(dev?'development':'production')}}}},
      minify:minify?{compress,mangle:true}:undefined}});
  check(result.code,source,filename);
  return wrap(result.code,modes,result.map ? JSON.parse(result.map) : undefined,false,compact);
}
module.exports = {transform};
