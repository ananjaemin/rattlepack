'use strict';
const {after,test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {bundle} = require('../bundle/index.cjs');
const {incremental} = require('../bundle/incremental.cjs');

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'context-')));
after(()=>fs.rmSync(base,{recursive:true,force:true}));

let projects = 0;
function project(files) {
  const root = path.join(base,'p'+projects++);
  write(root,{'package.json':'{}',...files});
  return root;
}
function write(root,files) {
  for (const [file,data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),data);
  }
}
async function run(code) {
  const ctx = {};
  vm.runInNewContext(code,ctx);
  await ctx.done;
  return ctx.answer && JSON.parse(JSON.stringify(ctx.answer));
}

const routes = {
  'app/index.js':'exports.name="index";globalThis.ran=(globalThis.ran||0)+1;',
  'app/b.ios.tsx':'export const name = "b.ios";',
  'app/b.android.tsx':'export const name = "b.android";',
  'app/tab/a.ts':'export const name = "a";',
  'app/data.json':'{"name":"data"}',
  'app/README.md':'Not a module',
  'app/__tests__/index.js':'throw Error("test")',
  'app/.hidden.js':'exports.name="hidden"',
};

for (const dev of [true,false]) for (const babel of [false,true]) {
  const options = {cacheDir:false,workers:1,dev,minify:!dev,babel};
  const fake = {'node_modules/@babel/core/index.js':
    'exports.transformFromAstSync=(ast,code)=>({code});exports.parseSync=s=>require('+
    JSON.stringify(require.resolve('@babel/parser'))+').parse(s,{sourceType:"module",plugins:["typescript"]});'};
  const answer = async (source,files=routes) =>
    run((await bundle({root:project({...files,...fake,'index.js':source}),...options})).code);
  const title = ` with dev ${dev} and Babel ${babel}`;

  test('require.context lists files and loads them on demand'+title,async()=>{
    assert.deepEqual(await answer('const c=require.context("./app");const before=globalThis.ran;'+
      'globalThis.answer=[c.keys(),before===undefined,c("./index.js").name,ran,c("./tab/a.ts").name,c("./data.json").name,typeof c("./no")]'),
    [['.hidden.js','./b.android.tsx','./b.ios.tsx','./data.json','./index.js','./tab/a.ts'],true,'index',1,'a','data','undefined']);
    assert.deepEqual(await answer('globalThis.answer=require.context("./app/",false,/^\\.\\/[a-z][a-z.]*\\.(js|tsx)$/).keys()'),
      ['./b.android.tsx','./b.ios.tsx','./index.js']);
    assert.deepEqual(await answer('globalThis.answer=require.context("app",undefined,/INDEX/i,undefined).keys()'),['./index.js']);
  });

  test('require.context has the modes of Metro'+title,async()=>{
    assert.deepEqual(await answer('const c=require.context("./app",true,/index/,"eager");const p=c("./index.js");const early=typeof ran;'+
      'globalThis.done=p.then(m=>{globalThis.answer=[early,m.name]})'),['undefined','index']);
    for (const mode of ['lazy','lazy-once'])
      assert.deepEqual(await answer('globalThis.done=require.context("./app",true,/index/,"'+mode+'")("./index.js").then(m=>{globalThis.answer=[m.name,m.default.name]})'),
        ['index','index']);
    assert.deepEqual(await answer('const c=require.context("./none");let code;try{c("./a")}catch(e){code=e.code}globalThis.answer=[c.keys(),code]'),
      [[],'MODULE_NOT_FOUND']);
  });

  test('wrong arguments of require.context fail the build'+title,async()=>{
    for (const [args,message] of [
      ['globalThis.dir',/index\.js:1:1 require\.context needs one directory/],
      ['"./app",globalThis.x',/index\.js:1:1 require\.context needs true or false/],
      ['"./app",true,globalThis.x',/index\.js:1:1 require\.context needs a regular expression/],
      ['"./app",true,/a/,"weak"',/index\.js:1:1 require\.context needs one of sync, eager, lazy, lazy-once/],
      ['"./app",true,/a/,"sync",1',/index\.js:1:1 require\.context takes four arguments/],
    ]) await assert.rejects(answer('require.context('+args+')'),message);
    assert.equal(await answer('globalThis.answer=(function(require){return require.context("./app",x=>x)})({context:()=>7})'),7);
  });
}

test('links are followed, and a circle ends',async()=>{
  const root = project({'lib/a.js':'module.exports=1','app/b.js':'module.exports=2',
    'index.js':'globalThis.answer=require.context("./app").keys()'});
  fs.symlinkSync('../lib',path.join(root,'app/lib'));
  fs.symlinkSync('.',path.join(root,'app/self'));
  fs.symlinkSync('gone',path.join(root,'app/broken.js'));
  assert.deepEqual(await run((await bundle({root,cacheDir:false,workers:1})).code),
    ['./b.js','./lib/a.js','./self/b.js','./self/lib/a.js']);
});

test('the source map stays right behind a call over several lines',async()=>{
  const source = 'const c = require.context(\n  "./app",\n  true,\n); globalThis.answer = c.keys(); throw Error("here");';
  const root = project({'index.js':source,'app/a.js':''});
  const {code,map} = await bundle({root,cacheDir:false,workers:1,dev:true,minify:false,sourceMap:'o.map'});
  const {FlattenMap,originalPositionFor} = require('@jridgewell/trace-mapping');
  const lines = code.split('\n'), line = lines.findIndex(text=>text.includes('Error("here")'));
  const found = originalPositionFor(new FlattenMap(String(map)),{line:line+1,column:lines[line].indexOf('Error("here")')});
  assert.deepEqual([found.source,found.line],['index.js',4]);
});

test('a cached build notices files that come and go',async()=>{
  const root = project({...routes,'index.js':'globalThis.answer=require.context("./app",true,/^\\.\\/\\w.*\\.(js|tsx?)$/).keys()'});
  const cacheDir = path.join(root,'cache');
  const build = async()=>run((await bundle({root,cacheDir,workers:1})).code);
  const first = await build();
  await new Promise(done=>setTimeout(done,20));
  await build();
  assert.deepEqual(await build(),first);
  write(root,{'app/tab/new.tsx':'','app/more/deep.js':''});
  assert.deepEqual(await build(),[...first,'./tab/new.tsx','./more/deep.js'].sort());
  fs.rmSync(path.join(root,'app/tab'),{recursive:true});
  assert.deepEqual(await build(),[...first.filter(name=>!name.includes('tab')),'./more/deep.js'].sort());
});

test('a watch session rebuilds for a new call, a new file and an edit',async()=>{
  const root = project({'app/a.js':'module.exports=1','index.js':'globalThis.answer=0'});
  const session = incremental({root,cacheDir:false,workers:1});
  const file = name=>path.join(root,name);
  const build = async files=>run((await session.build(files && new Set(files.map(file)))).code);
  try {
    assert.equal(await build(),0);
    write(root,{'index.js':'const c=require.context("./app");globalThis.answer=c.keys().map(c)'});
    assert.deepEqual(await build(['index.js']),[1]);
    write(root,{'app/a.js':'module.exports=2'});
    assert.deepEqual(await build(['app/a.js']),[2]);
    write(root,{'app/b.js':'module.exports=3'});
    assert.deepEqual(await build(['app/b.js']),[2,3]);
  } finally { await session.close(); }
});

test('every density of an image is one asset',async()=>{
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
  const root = project({'img/a.png':png,'img/a@2x.png':png,'index.js':'const c=require.context("./img");globalThis.answer=c.keys().map(c)',
    'node_modules/react-native/asset-registry.js':'exports.registerAsset=a=>a.name+a.scales'});
  const {code,assets} = await bundle({root,cacheDir:false,workers:1});
  assert.deepEqual([await run(code),assets.length],[['a1,2','a1,2'],1]);
});
