'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {parseSync} = require('oxc-parser');

const isFile = file=>!!fs.statSync(file,{throwIfNoEntry:false})?.isFile();

// JSON with comments, trailing commas and what else JavaScript allows in a
// literal. Null when the text is anything else.
function literal(source) {
  const {program,errors} = parseSync('config.js','('+source+'\n)');
  if (errors.length || program.body.length!==1) return null;
  const read = node=>{
    if (node.type==='ParenthesizedExpression') return read(node.expression);
    if (node.type==='Literal') return node.value;
    if (node.type==='ArrayExpression') return node.elements.map(item=>item && read(item));
    if (node.type==='UnaryExpression') return -read(node.argument);
    if (node.type!=='ObjectExpression') return undefined;
    return Object.fromEntries(node.properties.filter(item=>item.type==='Property')
      .map(({key,value})=>[key.name ?? key.value,read(value)]));
  };
  return read(program.body[0].expression);
}

// Where TypeScript looks for the file another one extends.
function parent(name,dir) {
  const names = name.endsWith('.json') ? [name] : [name+'.json',name];
  const near = [...names].reverse().map(name=>path.resolve(dir,name)).find(isFile);
  if (near) return near;
  if (!name.endsWith('.json')) names.push(name+'/tsconfig.json');
  for (let at=dir;;at=path.dirname(at)) {
    const file = names.map(name=>path.join(at,'node_modules',name)).find(isFile);
    if (file || at===path.dirname(at)) return file;
  }
}

function load(file,inputs,children=[]) {
  if (!file || children.includes(file)) return {};
  inputs.add(file);
  const source = fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
  const config = literal(source);
  if (!config || typeof config!=='object') throw Error(file+': Expected an object');
  const dir = path.dirname(file), merged = {};
  for (const name of [config.extends ?? []].flat()) {
    if (typeof name!=='string') continue;
    const {baseUrl,paths,from} = load(parent(name,dir),inputs,[...children,file]);
    if (baseUrl!==undefined) merged.baseUrl = baseUrl;
    if (paths) Object.assign(merged,{paths,from});
  }
  const {baseUrl,paths} = config.compilerOptions ?? {};
  if (typeof baseUrl==='string') merged.baseUrl = baseUrl;
  if (paths && typeof paths==='object') Object.assign(merged,{paths,from:dir});
  return merged;
}

// The paths of an app's tsconfig.json, as absolute targets. `inputs` collects
// the files they come from.
function readPaths(root,inputs) {
  const file = ['tsconfig.json','jsconfig.json'].map(name=>path.join(root,name)).find(isFile);
  if (!file) return null;
  const {baseUrl,paths={},from} = load(file,inputs);
  const absolute = (dir,target)=>path.resolve(dir,target.replace(/^\$\{configDir\}/,root));
  const base = baseUrl===undefined ? null : absolute(root,baseUrl);
  const exact = {}, prefixes = {};
  for (const [name,list] of Object.entries(paths)) {
    if (!Array.isArray(list)) continue;
    const targets = list.filter(target=>typeof target==='string' && !target.endsWith('.d.ts'))
      .map(target=>absolute(base ?? from,target));
    if (!targets.length) continue;
    const star = name.indexOf('*');
    if (star<0) exact[name] = targets;
    else {
      const prefix = name.slice(0,star);
      prefixes[prefix] ??= [];
      prefixes[prefix].push({suffix:name.slice(star+1),targets});
    }
  }
  if (!base && !Object.keys(exact).length && !Object.keys(prefixes).length) return null;
  return {base,exact,prefixes};
}

// The files a request can stand for, in the order TypeScript tries them.
function expandPaths({base,exact,prefixes},request) {
  if (Object.hasOwn(exact,request)) return exact[request];
  const fill = (entry,rest)=>entry.targets.map(target=>
    target.replace('*',()=>rest.slice(0,rest.length-entry.suffix.length)));
  const names = Object.keys(prefixes).sort((a,b)=>b.length-a.length);
  const prefix = names.find(name=>request.startsWith(name));
  if (prefix===undefined) return base ? [path.resolve(base,request)] : [];
  const rest = request.slice(prefix.length);
  const entry = prefixes[prefix].find(({suffix})=>rest.endsWith(suffix));
  const found = entry ? fill(entry,rest) : [];
  if (prefix) for (const other of prefixes[''] ?? []) if (request.endsWith(other.suffix)) found.push(...fill(other,request));
  return found;
}

module.exports = {readPaths,expandPaths};
