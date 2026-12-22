'use strict';
const {hash} = require('node:crypto');
const {parentPort,workerData:options} = require('node:worker_threads');
const {esm}=require('./esm.cjs');
const {compactDefault} = require('./simple.cjs');
const {compile,wrap,importModes} = require('../transform/engine.cjs');
const {quote,separate,untag} = require('./dual.cjs');
const {check} = require('../transform/calls.cjs');

const inputs = options.babel && require('./babel-inputs.cjs').track();
if (!options.dev) options.compact = require('./compact.cjs')[options.minify?'compact':'slots'];

async function transform(source,file,separated=false) {
  if (options.babel && !file.endsWith('/react-native/Libraries/Utilities/HMRClient.js')) {
    const output = require('./babel.cjs').transform(source,file,options);
    return {...output,local:!/(^|[/\\])node_modules[/\\]/.test(file)};
  }
  const app = await compile(source,file,options);
  if (app) return {...app,local:true};
  if (/\bimport\s*\([^)]*[`+]/.test(source)) source = quote(source,file);
  const {transformVendor} = require('./vendor.cjs');
  const {code,sourcemap} = transformVendor(source,file,options);
  check(code,source,file);
  const modes = new Map();
  if (/\b(import|export)\b/.test(source)) {
    // Plain ESM dependencies only need static module metadata. Keep the
    // scope-aware path for mixed CommonJS and nonstandard syntax.
    if (/\.[cm]?js$/.test(file) && !/\brequire\b|\\u|@flow\b/.test(source)) {
      const metadata = importModes(source,file);
      if (metadata && options.minify && options.compact && !sourcemap) {
        const simple = compactDefault(code,metadata);
        if (simple) return simple;
      }
      if (metadata) return wrap(code,metadata,sourcemap,false,options.compact);
    }
    // Flow declarations may not be representable in the TypeScript AST.
    const {extract} = require('../graph/extract.cjs');
    for (const {request,mode} of extract(source,file)) {
      if ((modes.get(request) ?? mode)!==mode) {
        if (separated) throw Error('Cannot separate import and require of '+JSON.stringify(request));
        const tagged = separate(source,file);
        const output = await transform(tagged.source,file,true);
        if (output.sourcemap) output.sourcemap = tagged.restore(output.sourcemap);
        return output;
      }
      modes.set(request,mode);
    }
  }
  return wrap(code,modes,sourcemap,false,options.compact);
}

async function compileFile(path,source) {
  if (options.minify && options.compact && !options.sourcemap && !options.babel && path.includes('/node_modules/') && path.endsWith('.js')) {
    const fast = esm(source);
    if(fast)return fast;
  }
  const output = await transform(source,path);
  output.dependencies = output.dependencies.map(({name,data})=>{
    const request = untag(name);
    if (request!==null) return {request,mode:'import',key:JSON.stringify([request,true])};
    return {request:name,mode:data.isESMImport?'import':'require',key:data.key};
  });
  return output;
}

parentPort.on('message',async ({path,source,incremental,files})=>{
  try {
    if (path===null) return parentPort.postMessage({inputs:inputs()});
    if (files) {
      const results = [];
      for (path of files) {
        const text = source[results.length];
        const id = hash('sha256',text);
        results.push({path,id,output:await compileFile(path,text)});
      }
      return parentPort.postMessage({results});
    }
    const output = await compileFile(path,source);
    parentPort.postMessage({path,output,inputs:incremental && inputs ? inputs() : undefined});
  } catch (error) {
    parentPort.postMessage({path,error:error.message,inputs:incremental && inputs ? inputs() : undefined});
  }
});
