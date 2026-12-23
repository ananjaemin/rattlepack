'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const {setTimeout:delay} = require('node:timers/promises');
const metro = require('metro-resolver');
const {readConfig} = require('../bundle/config.cjs');
const {bundle} = require('../bundle/index.cjs');
const {incremental} = require('../bundle/incremental.cjs');
const {discover} = require('../graph/index.cjs');
const {router} = require('../standalone/expo.cjs');

function project(t,files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-config-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root = path.join(base,'app');
  const write = (name,text)=>{
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof text==='string' ? text : JSON.stringify(text));
    return file;
  };
  write('package.json',{private:true});
  for (const [name,text] of Object.entries(files)) write(name,text);
  return {base,root,write,options:{root,workers:1,cacheDir:path.join(base,'cache')}};
}

function execute(code) {
  const context = vm.createContext({});
  vm.runInContext(code,context);
  return context.answer;
}

test('settings are resolved from the app root',t=>{
  const {base,root,write} = project(t,{});
  assert.deepEqual(readConfig(root),{watchFolders:[],polyfills:[]});
  fs.mkdirSync(path.join(base,'shared'));
  write('rattlepack.json',{alias:{'@':'./src',ui:'../shared',old:'@scope/new'},sourceExts:['e2e.ts','js'],
    watchFolders:['../shared'],polyfills:['./polyfill'],inlineRem:16,expo:false});
  assert.deepEqual(readConfig(root),{alias:{'@':path.join(root,'src'),ui:path.join(base,'shared'),old:'@scope/new'},
    sourceExts:['e2e.ts','js'],watchFolders:[path.join(base,'shared')],polyfills:['./polyfill'],inlineRem:16,expo:false});
});

test('a setting that would have no effect is an error',t=>{
  const {root,write} = project(t,{});
  for (const [config,message] of [
    ['{',/^rattlepack\.json: .*JSON/],
    [[],/expects an object/],
    [{aliases:{}},/unknown setting "aliases"\. Expected alias, sourceExts, watchFolders, polyfills, inlineRem, expo/],
    [{alias:['@']},/alias expects an object/],
    [{alias:{'@':1}},/"@" expects a path, a package or false/],
    [{alias:{'@/*':'./src/*'}},/"@\/\*" is a name, without/],
    [{alias:{'./a':'./b'}},/Only names can be replaced/],
    [{sourceExts:'js'},/sourceExts expects names/],
    [{sourceExts:['.js']},/sourceExts expects names/],
    [{sourceExts:['mjs']},/needs "js" too/],
    [{sourceExts:['js','svg']},/"svg"\. Those files are assets/],
    [{watchFolders:['../missing']},/watchFolders names \.\.\/missing, which does not exist/],
    [{polyfills:'a'},/polyfills expects a list/],
    [{inlineRem:0},/inlineRem expects/],
    [{inlineRem:true},/inlineRem expects/],
    [{expo:'yes'},/expo expects true or false/],
  ]) {
    write('rattlepack.json',config);
    assert.throws(()=>readConfig(root),{message});
  }
});

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');

test('aliases replace whole names in every kind of import',async t=>{
  const {root,write,options} = project(t,{
    'index.js':`import a from '@/a'; import {b} from '@/deep/b'; import env from '$env'; import data from '@/data.json';
      import old from 'old'; import sub from 'old/sub'; import other from '@x/pkg'; const image = require('@/image.png');
      globalThis.answer=[a,b,env,data.n,old,sub,other,image].join();`,
    'src/a.ts':'export default "a" as string;',
    'src/deep/b.ios.tsx':'export const b = "b";',
    'lib/b.js':'export const b = "longest";',
    'src/data.json':{n:1},
    'config/dev.js':'export default "dev";',
    'node_modules/fresh/package.json':{main:'main.js'},
    'node_modules/fresh/main.js':'module.exports="fresh";',
    'node_modules/fresh/sub.js':'module.exports="sub";',
    'node_modules/@x/pkg/index.js':'module.exports="pkg";',
    'node_modules/react-native/package.json':{},
    'node_modules/react-native/asset-registry.js':'exports.registerAsset=asset=>asset.name+asset.scales;',
    'node_modules/react-native/setup-env.js':'',
    'node_modules/@react-native/js-polyfills/package.json':{},
    'node_modules/@react-native/js-polyfills/console.js':'',
    'node_modules/@react-native/js-polyfills/error-guard.js':'',
  });
  fs.writeFileSync(path.join(root,'src/image@2x.png'),image);
  const settings = alias=>{
    write('rattlepack.json',{alias});
    const {alias:resolved} = readConfig(root);
    return {...options,alias:resolved};
  };
  const alias = {'@':'./src',$env:'./config/dev.js',old:'fresh'};
  assert.equal(execute((await bundle(settings(alias))).code),'a,b,dev,1,fresh,sub,pkg,image2');
  // The same files with other settings are another build.
  const next = await bundle(settings({'@':'./src','@/deep':'./lib',$env:'./config/dev.js',old:'fresh'}));
  assert.equal(execute(next.code),'a,longest,dev,1,fresh,sub,pkg,image2');
  await assert.rejects(bundle(options),/Cannot resolve "?@\/a/);
});

test('an alias set to false leaves a package out',async t=>{
  const {root,write,options} = project(t,{
    'index.js':'globalThis.answer=0;',
    'src/a.js':`import fallback, * as all from 'tool'; import {on} from 'tool/deep/part'; import kept from 'toolbox';
      globalThis.answer=[typeof fallback,Object.keys(all).length,typeof on,JSON.stringify(require('@tool/ui')),kept].join();`,
    // Building this file would fail.
    'node_modules/tool/index.js':'require("tty");',
    'node_modules/toolbox/index.js':'module.exports="kept";',
    'rattlepack.json':{alias:{tool:false,'@tool':false}}});
  const settings = {...options,alias:readConfig(root).alias};
  const watch = incremental(settings);
  t.after(()=>watch.close());
  await watch.build();
  await delay(5);
  const edited = await watch.build(new Set([write('index.js','import "./src/a";')]));
  assert.equal(execute(String(edited.code)),'object,1,undefined,{},kept');
  assert.equal(String(edited.code),String((await bundle({...settings,cacheDir:false})).code));
  const expo = {linked:{tool:root},fallbacks:[]};
  assert.deepEqual(router(root,settings.alias,expo,true)(path.join(root,'index.js'),'tool/deep'),[]);
});

test('extensions are tried in the order Metro tries them',async t=>{
  const names = ['a.js','a.ts','a.e2e.ts','a.ios.ts','a.native.e2e.ts','b.mjs','b.js','c.mjs','d.ios.mjs','d.mjs','e.web','f/index.mjs'];
  const {root} = project(t,Object.fromEntries(names.map(name=>['src/'+name,''])));
  const exists = file=>fs.statSync(file,{throwIfNoEntry:false})?.isFile() ?? false;
  const origin = path.join(root,'src/index.js');
  for (const sourceExts of [undefined,['js','jsx','json','ts','tsx','mjs'],['e2e.ts','mjs','js','ts'],['web','js']]) {
    for (const name of 'abcdef') {
      const context = {originModulePath:origin,sourceExts:sourceExts ?? ['js','jsx','json','ts','tsx'],assetExts:new Set(),
        mainFields:['react-native','browser','main'],preferNativePlatform:true,allowHaste:false,disableHierarchicalLookup:false,
        nodeModulesPaths:[],extraNodeModules:null,customResolverOptions:{},unstable_conditionNames:[],
        unstable_conditionsByPlatform:{},unstable_enablePackageExports:true,unstable_logWarning() {},isESMImport:false,
        doesFileExist:exists,getPackage:()=>null,getPackageForModule:()=>null,resolveAsset:()=>null,
        fileSystemLookup(file) {
          const stat = fs.statSync(file,{throwIfNoEntry:false});
          return stat ? {exists:true,type:stat.isFile() ? 'f' : 'd',realPath:fs.realpathSync(file)} : {exists:false};
        }};
      let expected = null;
      try { expected = metro.resolve(context,'./'+name,'ios').filePath; } catch (error) { if (error instanceof TypeError) throw error; }
      const found = await discover(origin,'ios',1,null,{parsed:0,reused:0},null,{
        sourceExts,save() {},missing:()=>'\0missing',
        prepare:file=>({result:{code:'',dependencies:file===origin ? [{request:'./'+name,mode:'require',key:name}] : []}})});
      const [edge] = found.get(origin).dependencies;
      assert.equal(edge.path,expected ?? '\0missing',name+' with '+sourceExts);
    }
  }
});

test('a watch session follows aliases and extensions in a new import',async t=>{
  const {write,root,options} = project(t,{
    'index.js':'globalThis.answer=0;','src/a.e2e.ts':'export * from "@/b";','src/a.ts':'export const n=1;',
    'src/b.js':'export const n=2;'});
  const settings = {...options,alias:{'@':path.join(root,'src')},sourceExts:['e2e.ts','js','ts']};
  const watch = incremental(settings);
  t.after(()=>watch.close());
  await watch.build();
  await delay(5);
  const edited = await watch.build(new Set([write('index.js','import {n} from "@/a"; globalThis.answer=n;')]));
  assert.equal(edited.timings.incremental,true);
  assert.equal(execute(String(edited.code)),2);
  assert.equal(String(edited.code),String((await bundle({...settings,cacheDir:false})).code));
});

test('the bundle command reads rattlepack.json',t=>{
  const {base,root,write} = project(t,{
    'index.js':'import {n} from "@/a"; globalThis.answer=[n,globalThis.first,globalThis.second].join();',
    'src/a.js':'export const n=1;','src/a.mock.js':'export const n=2;',
    'first.js':'globalThis.first="first";','second.js':'globalThis.second=globalThis.first+"!";',
    'metro.config.js':'module.exports={resolver:{}}',
    'rattlepack.json':{alias:{'@':'./src'},sourceExts:['mock.js','js'],polyfills:['./first']}});
  const out = path.join(base,'out.js');
  const run = ()=>spawnSync(process.execPath,[require.resolve('../bundle/cli.cjs'),'--root',root,'--out',out,'--polyfill','./second'],
    {encoding:'utf8',env:{...process.env,RATTLEPACK_CACHE_DIR:path.join(base,'cache')}});
  const result = run();
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stderr,'');
  assert.equal(execute(fs.readFileSync(out,'utf8')),'2,first,first!');
  write('rattlepack.json',{alais:{}});
  assert.match(run().stderr,/rattlepack\.json: unknown setting "alais"/);
});
