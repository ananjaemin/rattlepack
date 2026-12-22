'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const extensions = ['.js','.cjs','.mjs','.json','.ts','.cts','.mts'];
const named = name => extensions.map(ext=>name+ext);

// What the React Native template ships, without comments and spacing. The
// default engine covers it, so there is nothing to warn about.
const defaults = new Set([
  "module.exports={presets:['module:@react-native/babel-preset']}",
  "module.exports={presets:['@react-native/babel-preset']}",
  "{'presets':['module:@react-native/babel-preset']}",
  "const{getDefaultConfig,mergeConfig}=require('@react-native/metro-config')constconfig={}module.exports=mergeConfig(getDefaultConfig(__dirname),config)",
  "const{getDefaultConfig}=require('@react-native/metro-config')module.exports=getDefaultConfig(__dirname)",
]);

function standard(file) {
  const text = fs.readFileSync(file,'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g,'')
    .replace(/["`]/g,"'").replace(/\s|;/g,'').replace(/,(?=[}\])])/g,'').replace(/^'usestrict'/,'');
  return defaults.has(text);
}

function find(dir,names,key) {
  for (const name of names) {
    const file = path.join(dir,name);
    if (fs.statSync(file,{throwIfNoEntry:false})?.isFile()) return standard(file) ? null : name;
  }
  try {
    if (Object.hasOwn(JSON.parse(fs.readFileSync(path.join(dir,'package.json'),'utf8')),key))
      return '"'+key+'" in package.json';
  } catch { /* The build reports an unreadable package.json. */ }
  return undefined;
}

function ignoredConfig(root,{babel=false,server=false} = {}) {
  const warnings = [];
  if (!babel) {
    const names = [...named('babel.config'),'.babelrc',...named('.babelrc')];
    const found = find(root,names,'babel');
    if (found) warnings.push(found+' is not used. '+
      (server ? 'The dev server does not run Babel plugins.' : 'Pass --babel to run it.'));
  }
  // Metro takes the nearest configuration up to the home directory.
  const names = [...named('metro.config'),...named('.config/metro')];
  for (let dir=root,previous;dir!==previous && previous!==os.homedir();previous=dir,dir=path.dirname(dir)) {
    const found = find(dir,names,'metro');
    if (found === undefined) continue;
    if (found) warnings.push((dir===root ? found : path.join(dir,found))+
      ' is not used. Rattlepack does not read Metro settings.');
    break;
  }
  return warnings;
}

// Remember what was reported, because every rebuild checks its files again.
function unwatched(roots) {
  const known = new Map();
  function owner(dir) {
    if (known.has(dir)) return known.get(dir);
    const parent = path.dirname(dir);
    const found = fs.existsSync(path.join(dir,'package.json')) ? dir : parent===dir ? null : owner(parent);
    known.set(dir,found);
    return found;
  }
  const reported = new Set();
  return files=>{
    const warnings = [];
    for (const file of files) {
      if (!path.isAbsolute(file) || file.includes('/node_modules/') ||
          roots.some(root=>file.startsWith(root+path.sep))) continue;
      const dir = owner(path.dirname(file)) ?? path.dirname(file);
      if (reported.has(dir)) continue;
      reported.add(dir);
      warnings.push(dir+' is outside the watched folders, so changes there can be missed. '+
        'Add it with --watch-folder, or --watchFolders in react-native start.');
    }
    return warnings;
  };
}

function warn(warnings) {
  for (const text of warnings) console.warn('[Rattlepack] '+text);
}

module.exports = {ignoredConfig,unwatched,warn};
