'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {WebSocket} = require('ws');
const {bundle} = require('../bundle/index.cjs');
const {start} = require('../hot/server.cjs');

// scripts/expo-smoke.sh compares the styles of a real app with NativeWind's own.
// This Tailwind gives every tw-* name in the content files a rule.
const packages = {
  '@babel/core':{'index.js':`exports.parseSync=()=>({program:{body:[]}});
    exports.transformFromAstSync=(ast,code)=>({code});`},
  nativewind:{'package.json':{version:'4.2.7'},'preset.js':'module.exports={nativewind:true};',
    'dist/metro/common.js':'exports.cssToReactNativeRuntimeOptions={};'},
  'react-native-css-interop':{'css-to-rn.js':`exports.cssToReactNativeRuntime=(css,{inlineRem,selectorPrefix})=>
      ({rules:JSON.parse(css),rem:inlineRem,prefix:selectorPrefix,flags:{os:process.env.NATIVEWIND_OS,mode:process.env.NODE_ENV}});`,
    'dist/runtime/native/styles.js':`exports.injectData=data=>{ globalThis.styles=data; };`},
  tailwindcss:{'package.json':{version:'3.4.19'},'lib/index.js':'module.exports=()=>null;',
    'loadConfig.js':'module.exports=file=>{ delete require.cache[file]; return require(file); };',
    'lib/util/resolveConfigPath.js':`const file=process.cwd()+'/tailwind.config.js';
      exports.resolveDefaultConfigPath=()=>require('fs').existsSync(file) ? file : null;`,
    'lib/cli/build/deps.js':`const fs=require('fs');
      exports.loadPostcssImport=exports.loadAutoprefixer=()=>()=>null;
      exports.loadPostcss=()=>()=>({process:async(css,{from})=>{
        const line=css.split('\\n').findIndex(text=>text.includes('@apply missing'))+1;
        if (line) throw Object.assign(Error(),{name:'CssSyntaxError',file:from,line,column:3,reason:'The missing class does not exist.'});
        const {content,theme}=require('../../../loadConfig')(process.cwd()+'/tailwind.config.js');
        const names=content.flatMap(file=>fs.readFileSync(file,'utf8').match(/tw-\\w+/g) ?? []);
        return {css:JSON.stringify(Object.fromEntries(names.map(name=>[name,theme]))),
          messages:[...content,process.cwd()+'/tailwind.config.js'].map(file=>({type:'dependency',file}))};
      }});`},
  'fast-glob':{'index.js':'exports.sync=()=>[];'},
};
const config = (theme,extra='')=>`module.exports={content:[__dirname+'/index.js'],theme:'${theme}',presets:[require('nativewind/preset')]${extra}};`;
const css = '@tailwind utilities;\n';

function project(t,files={}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-nativewind-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root = path.join(base,'app');
  const write = (name,text)=>{
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,typeof text==='string' ? text : JSON.stringify(text));
    return file;
  };
  write('package.json',{});
  for (const [name,{'package.json':manifest,...rest}] of Object.entries(packages)) {
    write('node_modules/'+name+'/package.json',{name,...manifest});
    for (const [file,text] of Object.entries(rest)) write('node_modules/'+name+'/'+file,text);
  }
  const app = {'index.js':'require("./styles.css"); globalThis.answer="tw-one";','styles.css':css,'tailwind.config.js':config('plain')};
  for (const [name,text] of Object.entries({...app,...files})) write(name,text);
  const build = options=>bundle({root,entry:'index.js',platform:'ios',workers:1,minify:false,babel:true,
    cacheDir:path.join(base,'cache'),...options});
  return {base,root,write,build};
}

function styles({code}) {
  const context = vm.createContext({});
  vm.runInContext(code,context);
  return JSON.parse(JSON.stringify(context.styles));
}

test('a stylesheet becomes the data of the NativeWind runtime and follows what it was made from',async t=>{
  const {build,write} = project(t);
  const first = await build();
  assert.deepEqual(styles(first),{rules:{'tw-one':'plain'},rem:14,flags:{os:'ios',mode:'production'}});
  const again = await build();
  assert.equal(again.transformed,0);
  assert.equal(again.code,first.code);
  write('index.js','require("./styles.css"); globalThis.answer="tw-two";');
  assert.deepEqual(styles(await build()).rules,{'tw-two':'plain'});
  write('tailwind.config.js',config('changed',",important:'#app'"));
  assert.deepEqual(styles(await build()),{rules:{'tw-two':'changed'},rem:14,prefix:'#app',flags:{os:'ios',mode:'production'}});
  assert.deepEqual(styles(await build({platform:'android',dev:true,inlineRem:16})),
    {rules:{'tw-two':'changed'},rem:16,prefix:'#app',flags:{os:'android',mode:'development'}});
});

test('what NativeWind could not style stops the build',async t=>{
  for (const [message,files,options] of [
    [/NativeWind needs the Babel config of the app\. Add --babel/,{},{babel:false}],
    [/NativeWind 4 is needed, found nativewind 5\.0\.0/,{'node_modules/nativewind/package.json':{version:'5.0.0'}}],
    [/NativeWind 4 needs Tailwind CSS 3, found tailwindcss 4\.0\.0/,{'node_modules/tailwindcss/package.json':{version:'4.0.0'}}],
    [/not configured with the NativeWind preset/,{'tailwind.config.js':'module.exports={content:[]};'}],
    [/metro\.config\.js sets inlineRem/,{'metro.config.js':'withNativeWind(config,{inlineRem:16})'}],
    [/styles\.css:2:3 .*missing class does not exist/,{'styles.css':css+'.a{@apply missing}'}],
  ]) await assert.rejects(project(t,files).build(options),{message});
  const {build} = project(t,{'metro.config.js':'withNativeWind(config,{inlineRem:16})'});
  assert.equal(styles(await build({inlineRem:16})).rem,16);
});

test('an edit of a class also sends the stylesheet, and only when it changed',async t=>{
  const {base,root,write} = project(t);
  const cache = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(base,'cache');
  const server = await start({root,port:0,watch:false,workers:1,babel:true});
  t.after(async()=>{
    await server.close();
    if (cache===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = cache;
  });
  const host = '127.0.0.1:'+server.port;
  const code = await (await fetch('http://'+host+'/index.bundle?platform=ios')).text();
  const socket = new WebSocket('ws://'+host+'/rattle-hot?platform=ios&entry=index.js&revision='+code.match(/"revision":"([^"]+)"/)[1]);
  await once(socket,'open');
  const save = async(name,text)=>{
    const [[data]] = await Promise.all([once(socket,'message'),server.change([write(name,text)])]);
    const {type,message,modules=[]} = JSON.parse(data);
    return {type,message,sent:modules.map(([,factory])=>factory.includes('injectData') ? factory.match(/"rules":(\{.*?\})/)[1] : 'app')};
  };
  const app = name=>'require("./styles.css"); globalThis.answer='+name+';';
  assert.deepEqual((await save('index.js',app('"tw-two"'))).sent,['app','{"tw-two":"plain"}']);
  assert.deepEqual((await save('index.js',app('["tw-two"]'))).sent,['app']);
  assert.deepEqual((await save('tailwind.config.js',config('changed'))).sent,['{"tw-two":"changed"}']);
  const broken = await save('styles.css',css+'.a{@apply missing}');
  assert.equal(broken.type,'error');
  assert.match(broken.message,/missing class does not exist/);
  assert.equal((await save('styles.css',css)).type,'clear');
});
