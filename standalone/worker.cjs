'use strict';
const {parentPort,workerData:options} = require('node:worker_threads');
const {compile,wrap} = require('../transform/engine.cjs');

const inputs = options.babel && require('./babel-inputs.cjs').track();
if (options.minify && !options.dev) options.compact = require('./compact.cjs').compact;

async function transform(source,file) {
  if (options.babel && !file.endsWith('/react-native/Libraries/Utilities/HMRClient.js')) {
    return require('./babel.cjs').transform(source,file,options);
  }
  const app = await compile(source,file,options);
  if (app) return {...app,local:true};
  const {transformVendor} = require('./vendor.cjs');
  const {code,sourcemap} = transformVendor(source,file,options);
  const modes = new Map();
  if (/\b(import|export)\b/.test(source)) {
    // Flow declarations may not be representable in the TypeScript AST.
    const {extract} = require('../graph/extract.cjs');
    for (const {request,mode} of extract(source,file)) modes.set(request,mode);
  }
  return wrap(code,modes,sourcemap,false,options.compact);
}

parentPort.on('message',async ({path,source,incremental})=>{
  try {
    if (path===null) return parentPort.postMessage({inputs:inputs()});
    const output = await transform(source,path);
    output.dependencies = output.dependencies.map(({name,data})=>({
      request:name,mode:data.isESMImport?'import':'require',key:data.key,
    }));
    parentPort.postMessage({path,output,inputs:incremental && inputs ? inputs() : undefined});
  } catch (error) {
    parentPort.postMessage({path,error:error.message});
  }
});
