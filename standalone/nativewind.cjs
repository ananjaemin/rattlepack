'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {fork} = require('node:child_process');
const {createRequire} = require('node:module');
const {named} = require('../graph/index.cjs');

// NativeWind 4 has its Metro config compile the stylesheet of an app with
// Tailwind into data that its runtime reads. This does the same.

const runtime = 'react-native-css-interop/dist/runtime/native/styles';

function locate(root) {
  const app = createRequire(path.join(root,'package.json'));
  let manifest;
  try { manifest = app.resolve('nativewind/package.json'); }
  catch (error) { if (error.code==='MODULE_NOT_FOUND') return null; throw error; }
  const {version} = JSON.parse(fs.readFileSync(manifest,'utf8'));
  if (!version.startsWith('4.')) throw Error('NativeWind 4 is needed, found nativewind '+version);
  return {manifest,load:createRequire(manifest)};
}

function usesTailwind(file) {
  return /\.css$/.test(file) && !/\.module(\.\w+)?\.css$/.test(file) &&
    /@tailwind\b|@import\s+(url\()?["']tailwindcss\//.test(fs.readFileSync(file,'utf8'));
}

// Tailwind keeps what it found in every file, so a second run takes
// milliseconds. The process stops after some minutes without work.
const children = new Map();
function compile(request,env) {
  const key = JSON.stringify([request,env]);
  let child = children.get(key);
  if (!child) {
    const proc = fork(require.resolve('./nativewind-worker.cjs'),[JSON.stringify(request)],
      {cwd:request.root,env:{...process.env,...env},execArgv:[],stdio:['ignore',2,2,'ipc']});
    const waiting = new Map();
    let last = 0;
    const stopped = error => {
      if (children.get(key)===child) children.delete(key);
      for (const {reject} of waiting.values()) reject(error);
      waiting.clear();
    };
    const hold = action => { proc[action](); proc.channel?.[action](); };
    child = {run:file=>new Promise((resolve,reject)=>{
      const id = ++last;
      hold('ref');
      waiting.set(id,{file,resolve,reject});
      proc.send({id,file},error=>{ if (error) stopped(error); });
    })};
    children.set(key,child);
    proc.on('error',stopped).on('exit',()=>stopped(Error('Tailwind stopped unexpectedly')));
    proc.on('disconnect',()=>{ if (children.get(key)===child) children.delete(key); });
    proc.on('message',({id,error,...result})=>{
      const {file,resolve,reject} = waiting.get(id);
      waiting.delete(id);
      if (!waiting.size) hold('unref');
      if (error) reject(Error(named(file,error)));
      else resolve(result);
    });
  }
  return child.run;
}

function styles({root,platform,dev,babel,inlineRem,expo}) {
  let run, found;
  function prepare() {
    found = locate(root);
    if (!found) return false;
    // Without its preset, NativeWind ignores every className.
    if (!babel) throw Error('NativeWind needs the Babel config of the app. Add --babel');
    if (inlineRem===undefined) for (const name of ['metro.config.js','metro.config.cjs','metro.config.mjs','metro.config.ts']) {
      let text;
      try { text = fs.readFileSync(path.join(root,name),'utf8'); } catch { continue; }
      if (/\binlineRem\b/.test(text)) throw Error(name+' sets inlineRem, which is not read. Set "inlineRem" in rattlepack.json too');
    }
    run = compile({root,manifest:found.manifest,inlineRem:inlineRem ?? 14},{...expo?.env,
      NODE_ENV:dev ? 'development' : 'production',NATIVEWIND_OS:platform,BROWSERSLIST:'last 1 version',BROWSERSLIST_ENV:'native',
      BROWSERSLIST_IGNORE_OLD_DATA:'1'});
    return true;
  }
  const dependencies = ()=>[{request:found.load.resolve(runtime),mode:'require',key:'styles'}];
  return {
    // Whether this file is a stylesheet that NativeWind compiles.
    match:file=>usesTailwind(file) && (!!run || prepare()),
    dependencies,
    async compile(file) {
      if (!run) prepare();
      const {data,inputs} = await run(file);
      return {inputs:[found.manifest,...inputs],output:{local:true,styles:true,dependencies:dependencies(),
        // The runtime updates the components that use a changed class.
        code:'__d(function(g,r,d,a,m,e,ids){r(ids[0]).injectData('+data+');'+(dev ? 'm.hot&&m.hot.accept();' : '')+'});'}};
    },
  };
}

module.exports = {styles};
