'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {variant} = require('./assets.cjs');

// The files below a directory in Metro's order: links are followed, and tests
// and version control are left out. Every directory read goes to `observe`,
// because a file added there changes the result.
function list(dir,recursive,observe) {
  const files = [];
  function walk(dir,followed) {
    observe(dir);
    let real, entries;
    try {
      real = fs.realpathSync(dir);
      entries = fs.readdirSync(real,{withFileTypes:true});
    } catch (error) { if (/^(ENOENT|ENOTDIR)$/.test(error.code)) return; throw error; }
    for (const entry of entries) {
      if (/^(__tests__|\.git|\.hg|\.sl)$/.test(entry.name)) continue;
      const file = path.join(dir,entry.name);
      const link = entry.isSymbolicLink() && path.join(real,entry.name);
      // A link that leads back to itself is followed once.
      if (link && followed.includes(link)) continue;
      const stat = link ? fs.statSync(file,{throwIfNoEntry:false}) : entry;
      if (stat?.isDirectory()) { if (recursive) walk(file,link ? [...followed,link] : followed); }
      else if (stat?.isFile()) files.push(file);
    }
  }
  walk(dir,[]);
  return files.sort();
}

// What require.context returns, as a module that is not on disk. Files that no
// import could load are left out.
function contextModule(dir,{recursive,pattern,flags,mode},isSource,isAsset,observe) {
  const filter = new RegExp(pattern,flags.replace(/[gy]/g,''));
  const lazy = mode.startsWith('lazy');
  const load = i=>lazy ? 'Promise.resolve().then(function(){return a(ids['+i+'])})' : 'r(ids['+i+'])';
  const dependencies = [], entries = [];
  for (const file of list(dir,recursive,observe)) {
    const relative = path.relative(dir,file);
    const asset = isAsset(file);
    if (!asset && !isSource(file) || !filter.test('./'+relative)) continue;
    // Metro leaves a hidden file at the top without its "./".
    const request = relative.startsWith('.') ? relative : './'+relative;
    const real = fs.realpathSync(file);
    entries.push(JSON.stringify(request)+':{enumerable:true,get:function(){return '+load(dependencies.length)+'}}');
    dependencies.push({request,mode:lazy?'import':'require',key:request,path:asset ? variant(real) : real});
  }
  const get = !entries.length ? 'var e=Error("No modules in context");e.code="MODULE_NOT_FOUND";throw e' :
    mode==='eager' ? 'return Promise.resolve().then(function(){return map[name]})' : 'return map[name]';
  const code = '__d(function(g,r,d,a,m,e,ids){var map=Object.defineProperties({},{'+entries.join()+'});'+
    'function context(name){'+get+'}'+
    'context.keys=function(){return Object.keys(map)};'+
    'context.resolve=function(){throw Error("require.context().resolve is not supported")};'+
    'm.exports=context;});';
  const id = createHash('sha256').update(JSON.stringify([recursive,pattern,flags,mode])).digest('hex').slice(0,16);
  return {path:'\0rattle:context:'+dir+'?'+id,dependencies,output:{code,dependencies:[]}};
}

module.exports = {contextModule};
