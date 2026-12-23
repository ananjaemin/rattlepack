'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {once} = require('node:events');
const {WebSocket} = require('ws');
const {bundle} = require('../bundle/index.cjs');
const {start} = require('../hot/server.cjs');
const {readPaths,expandPaths} = require('../standalone/tsconfig.cjs');

// scripts/expo-smoke.sh compares a real app with Expo's own bundles. These are
// the parts of Expo we ask, so that single rules can be tested.
const babel = JSON.stringify(require.resolve('@babel/core'));
const packages = {
  expo:{'package.json':{version:'58.0.1',dependencies:{'expo-asset':'*'}},
    'virtual/streams.js':'globalThis.log.push("streams");',
    'virtual/env.js':'export const env = process.env;',
    'build/winter/index.js':'globalThis.log.push("winter");',
    'build/async-require/hmr.js':'import "@expo/metro/metro-runtime/modules/HMRClient";',
    // Does what Expo's preset does with variables, and reports its caller.
    'internal/babel-preset.js':`module.exports=api=>{
      const caller = api.caller(caller=>JSON.stringify(caller));
      const {isDev} = JSON.parse(caller);
      return {plugins:[({types:t})=>({visitor:{
        Identifier(path) { if (path.node.name==='CALLER') path.replaceWith(t.stringLiteral(caller)); },
        MemberExpression(path) {
          if (!path.get('object').matchesPattern('process.env') || !path.node.property.name?.startsWith('EXPO_PUBLIC_')) return;
          if (!isDev) path.replaceWith(t.valueToNode(process.env[path.node.property.name]));
          else path.get('object').replaceWith(t.memberExpression(
            t.callExpression(t.identifier('require'),[t.stringLiteral('expo/virtual/env')]),t.identifier('env')));
        },
        Directive(path,state) { if (path.node.value.value==='use dom') state.file.metadata.expoDomComponentReference = 'x'; },
      }})]};
    };`,
    'internal/unstable-autolinking-exports.js':`const fs=require('fs'),path=require('path');
      exports.makeCachedDependenciesLinker=options=>options;
      exports.scanDependencyResolutionsForPlatform=async ({projectRoot},platform,names)=>Object.fromEntries(names
        .filter(name=>fs.existsSync(path.join(projectRoot,'node_modules',name)))
        .map(name=>[name,{name,path:path.join(projectRoot,'node_modules',name)}]));`},
  '@expo/cli':{},
  '@expo/metro-config':{},
  '@expo/config':{'index.js':`const fs=require('fs');
      exports.getConfig=root=>({exp:JSON.parse(fs.readFileSync(root+'/app.json','utf8').replace('$NAME',process.env.NAME)).expo});`,
    'paths.js':`exports.resolveEntryPoint=root=>root+'/src/main.js';`},
  '@expo/env':{'index.js':`const fs=require('fs');
      const parseEnv=text=>Object.fromEntries(text.split('\\n').filter(Boolean).map(line=>line.split('=')));
      exports.parseEnv=parseEnv;
      exports.parseProjectEnv=(root,{mode})=>({env:Object.assign({},...['.env','.env.'+mode,'.env.local','.env.'+mode+'.local']
        .filter(name=>fs.existsSync(root+'/'+name)).map(name=>parseEnv(fs.readFileSync(root+'/'+name,'utf8'))))});`},
  '@babel/core':{'index.js':'module.exports=require('+babel+');'},
  'react-native':{'setup-env.js':'globalThis.log.push("setup");',
    'asset-registry.js':'exports.registerAsset=asset=>asset;'},
  '@react-native/js-polyfills':{'console.js':'globalThis.log=["console"];','error-guard.js':'globalThis.log.push("guard");'},
};

function project(t,files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-expo-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root = path.join(base,'app');
  const write = (name,text)=>{
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof text==='string' || Buffer.isBuffer(text) ? text : JSON.stringify(text));
    return file;
  };
  write('package.json',{private:true,dependencies:{expo:'*'}});
  write('app.json',{expo:{}});
  for (const [name,{'package.json':manifest,...rest}] of Object.entries(packages)) {
    write('node_modules/'+name+'/package.json',{name,...manifest});
    for (const [file,text] of Object.entries(rest)) write('node_modules/'+name+'/'+file,text);
  }
  for (const [name,text] of Object.entries(files)) write(name,text);
  const build = options=>bundle({root,entry:'index.js',platform:'ios',workers:1,minify:false,cacheDir:path.join(base,'cache'),...options});
  return {root,write,build};
}

function execute({code}) {
  const context = vm.createContext({});
  vm.runInContext(code,context);
  // Values of another realm do not compare as equal.
  return JSON.parse(JSON.stringify({answer:context.answer,log:context.log}));
}

for (const dev of [false,true]) {
  test('Expo code runs around the setup of React Native with dev '+dev,async t=>{
    const {build} = project(t,{'node_modules/@expo/metro-runtime/index.js':'globalThis.log.push("runtime");',
      'node_modules/@expo/metro-runtime/package.json':{},
      'index.js':'import * as hmr from "expo/build/async-require/hmr"; globalThis.log.push("entry"); globalThis.answer=typeof hmr.default.setup;'});
    const {answer,log} = execute(await build({dev}));
    assert.deepEqual(log,['console','guard','streams','setup','winter','runtime','entry']);
    // Our own client applies the updates, also in an app that only uses packages from Expo.
    assert.equal(answer,'function');
    for (const babel of [false,true]) assert.equal(execute(await build({dev,expo:false,babel})).answer,'function');
  });

  test('public variables come from the .env files and secrets stay out with dev '+dev,async t=>{
    const {build,write} = project(t,{'index.js':'globalThis.answer=[process.env.EXPO_PUBLIC_A,process.env.EXPO_PUBLIC_B];',
      '.env':'EXPO_PUBLIC_A=one\nSECRET=hidden-value','.env.local':'EXPO_PUBLIC_B=local',
      '.env.production':'EXPO_PUBLIC_A=prod'});
    const first = await build({dev,sourceMap:'out.map'});
    assert.deepEqual(execute(first).answer,[dev ? 'one' : 'prod','local']);
    for (const text of [first.code,first.map]) assert(!text.includes('hidden-value'));
    write('.env.local','EXPO_PUBLIC_B=changed');
    assert.equal(execute(await build({dev})).answer[1],'changed');
    assert.equal(process.env.EXPO_PUBLIC_B,undefined);
    // A variable of the shell wins.
    process.env.EXPO_PUBLIC_B = 'shell';
    try { assert.equal(execute(await build({dev})).answer[1],'shell'); }
    finally { delete process.env.EXPO_PUBLIC_B; }
  });
}

test('the preset learns how the app is built',async t=>{
  const {build,write} = project(t,{'index.js':'import dep from "dep"; globalThis.answer=[CALLER,dep];',
    'app.json':{expo:{experiments:{reactCompiler:true,baseUrl:'/base '},extra:{router:{root:'$NAME'}}}},'.env':'NAME=routes',
    'node_modules/dep/index.js':'export default CALLER;','node_modules/@babel/runtime/package.json':{version:'7.9.0'}});
  const [app,dep] = execute(await build()).answer.map(text=>JSON.parse(text));
  assert.deepEqual({...app,projectRoot:null},{name:'metro',bundler:'metro',platform:'ios',isServer:false,isReactServer:false,
    baseUrl:'/base',routerRoot:'routes',isDev:false,supportsStaticESM:true,engine:'hermes',projectRoot:null,isHMREnabled:true,
    supportsReactCompiler:true,babelRuntimeVersion:'7.9.0',isNodeModule:false,metroSourceType:'module'});
  assert.equal(dep.isNodeModule,true);
  write('app.json',{expo:{extra:{router:{asyncRoutes:{ios:true}}}}});
  const [dev] = execute(await build({dev:true})).answer.map(text=>JSON.parse(text));
  assert.deepEqual([dev.isDev,dev.asyncRoutes,dev.routerRoot,dev.supportsReactCompiler],[true,true,'app',undefined]);
});

test('the preset decides about Platform',async t=>{
  const {build} = project(t,{'index.js':'import {Platform} from "react-native"; globalThis.answer=[Platform.OS,Platform.select({ios:1,android:require("./other").default})];',
    'other.js':'export default "other";','node_modules/react-native/index.js':'exports.Platform={OS:"own",select:spec=>spec.android};'});
  assert.deepEqual(execute(await build({dev:true})).answer,['own','other']);
});

test('an app with its own Babel config runs that instead of the preset',async t=>{
  const {build} = project(t,{'index.js':'globalThis.answer=[OWN,typeof CALLER];',
    'babel.config.js':'module.exports=api=>(api.cache(true),{plugins:[({types:t})=>({visitor:{Identifier(path){if(path.node.name==="OWN")path.replaceWith(t.stringLiteral("own"))}}})]});'});
  assert.deepEqual(execute(await build()).answer,['own','undefined']);
});

test('the paths of tsconfig.json apply to the app and fall back to packages',async t=>{
  const {build} = project(t,{'index.js':`import a from '@/a'; import b from 'both'; import c from 'only'; import dep from 'dep'; import image from '@/image.png';
      globalThis.answer=[a,b,c,dep,image.name];`,
    'tsconfig.json':'{\n  // the base has more\n  "extends": "./base",\n  "compilerOptions": {"paths": {"@/*": ["./missing/*", "./src/*"], "both": ["./src/both"], "only": ["./gone"], "@/inner": ["./src/wrong"]}},\n}',
    'base.json':'{"compilerOptions":{"strict":true}}',
    'src/a.ts':'export default "a";','src/both.js':'export default "path";','src/wrong.js':'export default "wrong";',
    'src/image.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64'),
    'node_modules/both/index.js':'export default "package";','node_modules/only/index.js':'export default "package";',
    'node_modules/@/inner.js':'export default "inner";','node_modules/dep/index.js':'export {default} from "@/inner";'});
  assert.deepEqual(execute(await build()).answer,['a','path','package','inner','image']);
});

test('tsconfig.json reads what TypeScript reads',t=>{
  const {root,write} = project(t,{'tsconfig.json':{extends:['shared/base.json','./near'],compilerOptions:{baseUrl:'.'}},
    'node_modules/shared/base.json':{compilerOptions:{paths:{'a/*':['./first/*']}}},
    'near.json':{compilerOptions:{paths:{'#x/*.js':['lib/*.ts'],'#x/y/*':['deep/*'],'*':['any/*'],one:['${configDir}/one'],types:['./a.d.ts']}}}});
  const inputs = new Set();
  const expand = request=>expandPaths(readPaths(root,inputs),request).map(file=>path.relative(root,file));
  assert.deepEqual(expand('#x/a.js'),['lib/a.ts','any/#x/a.js']);
  assert.deepEqual(expand('#x/y/a.js'),['deep/a.js','any/#x/y/a.js']);
  assert.deepEqual(expand('one'),['one']);
  assert.deepEqual(expand('other'),['any/other']);
  assert.equal(inputs.size,3);
  write('tsconfig.json',{compilerOptions:{baseUrl:'./src'}});
  assert.deepEqual(expandPaths(readPaths(root,new Set()),'a/b'),[path.join(root,'src/a/b')]);
  write('tsconfig.json','{"compilerOptions": ');
  assert.throws(()=>readPaths(root,new Set()),/tsconfig\.json: Expected an object/);
});

test('every copy of a native module becomes the linked one',async t=>{
  const {build} = project(t,{'index.js':'import dep from "dep"; import own from "react"; globalThis.answer=[dep,own];',
    'node_modules/react/package.json':{},'node_modules/react/index.js':'export default "app";',
    'node_modules/dep/index.js':'export {default} from "react";',
    'node_modules/dep/node_modules/react/index.js':'export default "nested";'});
  assert.deepEqual(execute(await build()).answer,['app','app']);
});

test('packages of Expo find what only Expo depends on',async t=>{
  const {build} = project(t,{'index.js':'import dep from "dep"; globalThis.answer=dep;',
    'node_modules/dep/index.js':'export {default} from "expo-asset";',
    'node_modules/expo/node_modules/expo-asset/index.js':'export default "asset";'});
  assert.equal(execute(await build()).answer,'asset');
});

test('files for the web and the server stay out of the app',async t=>{
  const {build} = project(t,{'index.js':`import './global.css'; import styles from './a.module.css';
      const routes = require.context('./app'); globalThis.answer=[Object.keys(styles),routes.keys().map(key=>[key,Object.keys(routes(key))])];`,
    'global.css':'body {}','a.module.css':'.a {}','app/index.js':'export default 1;','app/+html.js':'import "react-dom/server"; export default 1;',
    'app/user+api.js':'import "node:fs"; export function GET() {}','app/+middleware.js':'import "node:fs"; export default 1;'});
  assert.deepEqual(execute(await build()).answer,[['unstable_styles'],
    [['./+html.js',[]],['./+middleware.js',[]],['./index.js',['default']],['./user+api.js',[]]]]);
});

test('Expo resolves a subpath with the nearest manifest, and the package map before exports',async t=>{
  const {build,write} = project(t,{'index.js':`import a from 'nested/sub'; import b from 'mapped/file'; import c from 'mapped/out'; import d from 'mapped/far'; import e from 'mapped';
      globalThis.answer=[a,b,c,d,e];`,
    'node_modules/nested/package.json':{exports:{'./sub':'./sub/exported.js'}},
    'node_modules/nested/sub/package.json':{main:'legacy.js'},
    'node_modules/nested/sub/exported.js':'export default "exported";','node_modules/nested/sub/legacy.js':'export default "legacy";',
    'node_modules/mapped/package.json':{exports:{'.':'./main.js','./file':'./file.js','./other':'./moved.js','./out':'./out.js','./far':'./dist/far.js'},
      'react-native':{'./file':'./other','./out.js':'./mapped.js','./dist/far.js':'./mapped.js'}},
    'node_modules/mapped/main.js':'export default "main";','node_modules/mapped/file.js':'export default "file";',
    'node_modules/mapped/moved.js':'export default "moved";','node_modules/mapped/out.js':'export default "out";',
    'node_modules/mapped/dist/far.js':'export default "far";',
    'node_modules/mapped/mapped.js':'export default "mapped";'});
  assert.deepEqual(execute(await build()).answer,['legacy','moved','mapped','far','main']);
  write('rattlepack.json',{});
  assert.deepEqual(execute(await build({expo:false,polyfills:[]})).answer,['exported','file','mapped','mapped','main']);
});

test('what an Expo build cannot do stops it',async t=>{
  const {build,write} = project(t,{'index.js':'globalThis.answer=1;'});
  write('app.json',{expo:{experiments:{reactServerFunctions:true}}});
  await assert.rejects(build(),/experiments\.reactServerFunctions in the app config is not supported/);
  write('app.json',{expo:{}});
  write('index.js','"use dom"; globalThis.answer=1;');
  await assert.rejects(build(),/index\.js: DOM components \('use dom'\) are not supported/);
  write('index.js','globalThis.answer=1;');
  write('node_modules/expo/package.json',{version:'57.0.0'});
  await assert.rejects(build(),/Expo SDK 58 or newer is needed, found expo 57\.0\.0\..*"expo": false/);
  assert.equal(execute(await build({expo:false})).answer,1);
  // Node remembers where it found a package.
  const missing = project(t,{'index.js':''});
  fs.rmSync(path.join(missing.root,'node_modules/expo'),{recursive:true});
  await assert.rejects(missing.build(),/Cannot find expo\. Install the dependencies/);
});

test('the dev server answers what a debug build asks for and follows edits and .env files',async t=>{
  const {root,write} = project(t,{'src/main.js':'globalThis.answer=[require("./text").text,process.env.EXPO_PUBLIC_A];',
    'src/text.js':'exports.text="one"; module.hot.accept();','.env':'EXPO_PUBLIC_A=first\n'});
  const server = await start({root,port:0,watch:false,workers:1});
  t.after(()=>server.close());
  const host = '127.0.0.1:'+server.port;
  const load = async()=>(await fetch('http://'+host+'/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true')).text();
  const connect = async code=>{
    const [,revision] = code.match(/"revision":"([^"]+)"/);
    const socket = new WebSocket('ws://'+host+'/rattle-hot?platform=ios&entry=index.js&revision='+revision);
    t.after(()=>socket.terminate());
    await once(socket,'open');
    return async(name,text)=>{
      const [[data]] = await Promise.all([once(socket,'message'),server.change([write(name,text)])]);
      return JSON.parse(data);
    };
  };
  const code = await load();
  assert.match(code,/"src\/main\.js"/);
  assert.equal(code,await (await fetch('http://'+host+'/index.bundle?platform=ios')).text());
  const save = await connect(code);
  const {type,modules} = await save('src/text.js','exports.text="two"; module.hot.accept();');
  assert.equal(type,'update');
  assert.match(modules[0][1],/two/);
  assert.equal((await save('.env','EXPO_PUBLIC_A=second\n')).type,'reload');
  const next = await load();
  assert.match(next,/"EXPO_PUBLIC_A":"second"/);
  assert.equal((await (await connect(next))('.env.local','EXPO_PUBLIC_A=third\n')).type,'reload');
  assert.match(await load(),/"EXPO_PUBLIC_A":"third"/);
});

test('only an Expo app has the virtual entry',async t=>{
  const {root} = project(t,{'index.js':'globalThis.answer=1;'});
  const server = await start({root,port:0,watch:false,workers:1,expo:false});
  t.after(()=>server.close());
  assert.equal((await fetch('http://127.0.0.1:'+server.port+'/.expo/.virtual-metro-entry.bundle?platform=ios')).status,403);
});
