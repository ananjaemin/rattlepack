'use strict';
const {hash} = require('node:crypto');
const {parentPort,workerData:options} = require('node:worker_threads');
const {esm}=require('./esm.cjs');
const {compile,wrap} = require('../transform/engine.cjs');
const {quote,separate,untag} = require('./dual.cjs');
const {at,check} = require('../transform/calls.cjs');
const {required} = require('../transform/erase.cjs');
const {spec} = require('./codegen.cjs');
const {section} = require('../bundle/sources.cjs');

const inputs = options.babel && require('./babel-inputs.cjs').track();
// Expo's preset and the project's plugins read variables of the .env files. A
// worker has its own copy of the environment.
if (options.expo) Object.assign(process.env,options.expo.env);
if (!options.dev) options.compact = require('./compact.cjs')[options.minify?'compact':'slots'];

// The standalone socket owns updates. The native bridge still calls these
// methods during bootstrap even when the Metro client is not installed. An app
// that only uses a few packages from Expo can load Expo's client too.
const client = /\/(react-native\/Libraries\/Utilities\/HMRClient|expo\/build\/async-require\/hmr)\.js$/;
const bridge = 'const noop=function(){};module.exports={__esModule:true,default:{setup:noop,enable:noop,disable:noop,registerBundle:noop,log:noop}};';

async function transform(source,file) {
  if (options.babel) {
    const babel = require('./babel.cjs');
    return {...reduced(babel,source,file) ?? babel.transform(source,file,options),local:!/(^|[/\\])node_modules[/\\]/.test(file)};
  }
  const app = await compile(source,file,options);
  return app ? {...app,local:true} : vendor(source,file,options);
}

// The whole configuration also takes what this cannot read, and reports errors.
function reduced(babel,source,file) {
  try {
    const output = babel.reduce(source,file,options);
    return output && vendor(output.source,file,{...options,plain:output.plain,inputMap:output.map});
  } catch { return null; }
}

// What a file does not require it imports, apart from the modules that the
// compiler adds. Mostly the text shows which is which, and no parser has to look.
const unclear = /@swc\/helpers|\/jsx-(?:dev-)?runtime|flow-enums-runtime/;
const added = /^@swc\/helpers\/|\/jsx-(?:dev-)?runtime$|^flow-enums-runtime$/;

function vendor(source,file,options,separated=false) {
  if (/\bimport\s*\([^)]*[`+]/.test(source)) source = quote(source,file);
  const {transformVendor} = require('./vendor.cjs');
  const {code,sourcemap} = transformVendor(source,file,options);
  check(code,source,file);
  const modes = new Map();
  if (/\b(import|export)\b/.test(source)) {
    const names = unclear.test(source) || spec.test(source) ? null : required(source);
    if (names) return wrap(code,{get:name=>names.has(name) || added.test(name) ? 'require' : 'import'},sourcemap,false,options.compact);
    // Flow declarations may not be representable in the TypeScript AST.
    const {extract} = require('../graph/extract.cjs');
    for (const {request,mode} of extract(source,file)) {
      if ((modes.get(request) ?? mode)!==mode) {
        if (separated) throw Error('Cannot separate import and require of '+JSON.stringify(request));
        const tagged = separate(source,file);
        const output = vendor(tagged.source,file,options,true);
        if (output.sourcemap) output.sourcemap = tagged.restore(output.sourcemap);
        return output;
      }
      modes.set(request,mode);
    }
  }
  return wrap(code,modes,sourcemap,false,options.compact);
}

// Babel and Hermes put the position behind the message, and count columns from
// zero. Every other error starts with it.
function located({message,loc},file) {
  if (!loc) return message;
  return at(file,loc)+message.replace(file+': ','').replace(' ('+loc.line+':'+loc.column+')','');
}

async function compileFile(path,source) {
  if (client.test(path)) source = bridge;
  if (options.expo) source = require('./expo.cjs').replace(path,source,options);
  if (options.minify && options.compact && !options.sourcemap && !options.babel && path.includes('/node_modules/') && path.endsWith('.js')) {
    const fast = esm(source);
    if(fast)return fast;
  }
  const output = await transform(source,path);
  output.dependencies = output.dependencies.map(({name,data})=>{
    if (data.context) return {request:data.context.directory,mode:'require',key:data.key,context:data.context};
    const request = untag(name);
    if (request!==null) return {request,mode:'import',key:JSON.stringify([request,true])};
    return {request:name,mode:data.isESMImport?'import':'require',key:data.key};
  });
  return output;
}

// A build only copies this into its map. The map of a generated file also holds
// another file, which can change on its own.
function describe(path,source,output) {
  if (output.sourcemap?.sources.length===1) {
    output.section = section(options.root,path,output.sourcemap,source);
    delete output.sourcemap;
  }
  return output;
}

if (options.warm) require('./babel.cjs').warm(options.warm,options);

parentPort.on('message',async ({path,source,incremental,sourcemap,files})=>{
  try {
    if (path===null) return parentPort.postMessage({inputs:inputs()});
    if (files) {
      const results = [];
      for (path of files) {
        const text = source[results.length];
        const id = hash('sha256',text);
        results.push({path,id,output:describe(path,text,await compileFile(path,text))});
      }
      return parentPort.postMessage({results});
    }
    if (sourcemap!==undefined) options.sourcemap = sourcemap;
    const output = await compileFile(path,source);
    if (sourcemap===undefined) describe(path,source,output);
    parentPort.postMessage({path,output,inputs:incremental && inputs ? inputs() : undefined});
  } catch (error) {
    parentPort.postMessage({path,error:located(error,path),inputs:incremental && inputs ? inputs() : undefined});
  }
});
