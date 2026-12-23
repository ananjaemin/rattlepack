'use strict';
// Compares the bundles and assets expo-smoke.sh built. Every difference that is
// not listed here fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [dir,app] = process.argv.slice(2);
const read = name=>fs.readFileSync(path.join(dir,name),'utf8');

const allowed = [
  // Each bundler has its own runtime, hot update client and import() loader.
  /^__prelude__$|^\0/,
  /\/@expo\/cli\/build\/metro-require\//,
  /\/metro-runtime\//,
  /^node_modules\/expo\/(build|src|internal)\/async-require/,
  /^node_modules\/react-native\/Libraries\/Utilities\/HMRClient\.js$/,
  // The reference adds these as scripts, without a name in development.
  /^node_modules\/@react-native\/js-polyfills\//,
  /^node_modules\/expo\/virtual\/streams\.js$/,
  // The module of require.context('./app') has a generated name.
  /^src\/app\?ctx=/,
  // SWC compiles what Babel's plugins have no part in, with its own helpers.
  /^node_modules\/@swc\/helpers\//,
];
// Only in the names of source maps: files without code of their own, and packages
// whose maps lead to the sources they were built from.
const unmapped = [/\.(png|xml|ttf|json)$/,/[./]types\.[jt]s$/,/^node_modules\/(whatwg-url-minimum|@radix-ui)\//];

// A development bundle names every module at the end of its definition.
function modules(code) {
  return [...code.matchAll(/,\d+,\[[\d,\-nul]*\],("(?:[^"\\]|\\.)*")\);/g)].map(match=>JSON.parse(match[1]));
}

function sources(text) {
  const map = JSON.parse(text);
  return (map.sections ?? [{map}]).flatMap(section=>section.map.sources)
    .map(name=>path.isAbsolute(name) && name.startsWith(app) ? path.relative(app,name) : name.replace(/^\//,''));
}

function compare(name,reference,actual,rules) {
  const list = names=>[...new Set(names)].filter(name=>!rules.some(rule=>rule.test(name))).sort();
  const [expected,found] = [list(reference),list(actual)];
  assert(expected.length>1000,name+': the reference has only '+expected.length+' modules');
  assert.deepEqual({missing:expected.filter(file=>!found.includes(file)),added:found.filter(file=>!expected.includes(file))},
    {missing:[],added:[]},name);
  console.log(name,expected.length,'modules match');
}

function files(folder) {
  return fs.readdirSync(folder,{recursive:true,withFileTypes:true}).filter(item=>item.isFile())
    .map(item=>path.relative(folder,path.join(item.parentPath,item.name))).sort();
}

// React Compiler gives every component it changed a cache of this size.
function compiled(code) {
  return [...code.matchAll(/compiler[-_]?runtime\.c\)\((\d+)\)/gi)].map(match=>+match[1]).sort((a,b)=>a-b);
}

for (const platform of ['ios','android']) {
  const dev = platform+'-development', prod = platform+'-production';
  compare(dev,modules(read(dev+'-expo.js')),modules(read(dev+'.js')),allowed);
  compare(prod,sources(read(prod+'-expo.map')),sources(read(prod+'.map')),[...allowed,...unmapped]);
  const caches = compiled(read(prod+'-expo.js'));
  assert(caches.length,'React Compiler is off');
  assert.deepEqual(compiled(read(prod+'.js')),caches,prod+' React Compiler');
  for (const name of [dev,prod]) {
    const [expected,actual] = [name+'-expo-assets',name+'-assets'].map(folder=>path.join(dir,folder));
    assert.deepEqual(files(actual),files(expected),name+' assets');
    for (const file of files(expected)) {
      // Expo Router has both x.png and x@1x.png of these. We take the first.
      if (/(clear|close)-?_?icon\.png$/.test(file)) continue;
      const [ours,theirs] = [actual,expected].map(folder=>fs.readFileSync(path.join(folder,file)));
      // A list of names, in the order the modules were found.
      if (file==='raw/keep.xml') assert.deepEqual(...[ours,theirs].map(text=>/tools:keep="(.*)"/.exec(text)[1].split(',').sort()));
      else assert(ours.equals(theirs),name+': '+file);
    }
    console.log(name,files(expected).length,'assets match');
  }
}
