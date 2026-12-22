'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {bundle} = require('../bundle/index.cjs');
const {packageDir} = require('../bundle/packages.cjs');

// Each package lives in its own store folder next to links to what it declares,
// as pnpm without hoisting and Yarn's pnpm linker install them.
function install(t,app,packages) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-layouts-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const stored = name=>path.join(root,'node_modules/.store',name.replace('/','+'),'node_modules',name);
  const link = (from,name)=>{
    const file = path.join(from,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.symlinkSync(path.relative(path.dirname(file),stored(name)),file);
  };
  for (const [name,{dependencies=[],...files}] of Object.entries(packages)) {
    for (const [file,text] of Object.entries({'package.json':JSON.stringify({name}),...files})) {
      fs.mkdirSync(path.dirname(path.join(stored(name),file)),{recursive:true});
      fs.writeFileSync(path.join(stored(name),file),text);
    }
    for (const dependency of dependencies) link(path.join(stored(name),name.includes('/') ? '../..' : '..'),dependency);
  }
  for (const name of app.dependencies) link(path.join(root,'node_modules'),name);
  fs.writeFileSync(path.join(root,'package.json'),'{}');
  fs.writeFileSync(path.join(root,'index.js'),app.source);
  return {root,stored};
}

const reactNative = {dependencies:['hermes-compiler','@react-native/community-cli-plugin'],
  'setup-env.js':'globalThis.log.push("setup");'};
const tools = {
  'react-native':reactNative,
  'hermes-compiler':{},
  metro:{},
  '@react-native/community-cli-plugin':{dependencies:['metro']},
  '@react-native/metro-config':{dependencies:['@react-native/js-polyfills']},
  '@react-native/js-polyfills':{'console.js':'globalThis.log=["console"];','error-guard.js':'globalThis.log.push("guard");'},
};

test('tools are found through the packages that declare them',t=>{
  const {root,stored} = install(t,{dependencies:['react-native','@react-native/metro-config'],source:''},tools);
  for (const name of ['hermes-compiler','@react-native/js-polyfills','@react-native/community-cli-plugin'])
    assert.equal(packageDir(root,name),stored(name));
  // The template declares the plugin that depends on Metro.
  fs.mkdirSync(path.join(root,'node_modules/@react-native'),{recursive:true});
  fs.symlinkSync(stored('@react-native/community-cli-plugin'),path.join(root,'node_modules/@react-native/community-cli-plugin'));
  assert.equal(packageDir(root,'metro'),stored('metro'));
});

test('a missing tool is named',t=>{
  const {root} = install(t,{dependencies:['react-native'],source:''},{'react-native':{}});
  assert.throws(()=>packageDir(root,'hermes-compiler'),{code:'MODULE_NOT_FOUND',message:/Cannot find hermes-compiler\. Install/});
});

test('an app builds without hoisted packages',async t=>{
  const {root} = install(t,{dependencies:['react-native','@react-native/metro-config','a','shared'],
    source:'globalThis.result=[require("a"),require("shared").count];'},{...tools,
    a:{dependencies:['b'],'index.js':'module.exports=require("b");'},
    b:{dependencies:['shared'],'index.js':'module.exports=require("shared").count;'},
    shared:{'index.js':'globalThis.loads=(globalThis.loads||0)+1;exports.count=globalThis.loads;'},
  });
  for (const platform of ['ios','android']) {
    const {code} = await bundle({root,platform,workers:1,cacheDir:path.join(root,'.cache')});
    const context = vm.createContext({});
    vm.runInContext(code,context);
    assert.deepEqual([...context.log],['console','guard','setup']);
    // Two links to one package are one module.
    assert.deepEqual([...context.result],[1,1]);
  }
});

test('a package that is not declared fails the build',async t=>{
  const {root} = install(t,{dependencies:['a'],source:'require("a");require("b");'},
    {a:{dependencies:['b'],'index.js':'require("b");'},b:{'index.js':''}});
  await assert.rejects(bundle({root,workers:1,cacheDir:false}),/b/);
});
