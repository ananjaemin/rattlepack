'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {media} = require('../standalone/index.cjs');

const name = 'rattlepack.json';
const strings = value => Array.isArray(value) && value.every(item=>typeof item==='string' && item);

const checks = {
  alias(value) {
    if (!value || typeof value!=='object' || Array.isArray(value)) return 'expects an object';
    for (const [key,target] of Object.entries(value)) {
      if (target!==false && (typeof target!=='string' || !target))
        return JSON.stringify(key)+' expects a path, a package or false';
      // One name covers itself and everything below it, so "@/*" is just "@".
      if (key.includes('*') || target && target.includes('*') || key.endsWith('/'))
        return JSON.stringify(key)+' is a name, without "*" or "/" at its end';
      if (!key || /^[./]/.test(key)) return JSON.stringify(key)+' is a path. Only names can be replaced';
    }
  },
  sourceExts(value) {
    if (!strings(value) || !value.every(ext=>/^[\w-]+(\.[\w-]+)*$/.test(ext))) return 'expects names such as "ts" or "e2e.ts"';
    if (!value.includes('js')) return 'replaces the default list js, jsx, json, ts, tsx, so it needs "js" too';
    const asset = value.find(ext=>media.test('.'+ext));
    if (asset) return 'cannot contain "'+asset+'". Those files are assets';
  },
  watchFolders:value => strings(value) ? undefined : 'expects a list of directories',
  polyfills:value => strings(value) ? undefined : 'expects a list of modules',
  inlineRem:value => value===false || typeof value==='number' && value>0 ? undefined : 'expects a number or false',
  expo:value => typeof value==='boolean' ? undefined : 'expects true or false',
};

// Settings that every command of an app shares. Paths start at the app root.
function readConfig(root) {
  const file = path.join(root,name);
  let config;
  try { config = JSON.parse(fs.readFileSync(file,'utf8')); }
  catch (error) {
    if (error.code==='ENOENT') return {watchFolders:[],polyfills:[]};
    throw Error(name+': '+error.message);
  }
  if (!config || typeof config!=='object' || Array.isArray(config)) throw Error(name+' expects an object');
  for (const [key,value] of Object.entries(config)) {
    if (!Object.hasOwn(checks,key))
      throw Error(name+': unknown setting '+JSON.stringify(key)+'. Expected '+Object.keys(checks).join(', '));
    const problem = checks[key](value);
    if (problem) throw Error(name+': '+key+' '+problem);
  }
  const {alias,sourceExts,watchFolders=[],polyfills=[],inlineRem,expo} = config;
  return {
    alias:alias && Object.fromEntries(Object.entries(alias)
      .map(([key,target])=>[key,target && /^[./]/.test(target) ? path.resolve(root,target) : target])),
    sourceExts,polyfills,inlineRem,expo,
    watchFolders:watchFolders.map(dir=>{
      try { return fs.realpathSync(path.resolve(root,dir)); }
      catch { throw Error(name+': watchFolders names '+dir+', which does not exist'); }
    }),
  };
}

module.exports = {readConfig};
