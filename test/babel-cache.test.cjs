'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');

function fixture(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-babel-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const root = path.join(dir,'app');
  const out = path.join(dir,'output.js');
  function put(file,data) {
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),data);
  }
  put('package.json','{}');
  put('node_modules/@babel/core/index.js',`
    const path = require('node:path');
    exports.parseSync = ()=>({program:{body:[]}});
    exports.transformFromAstSync = (ast,source,{root,filename})=>{
      const transform = require(path.join(root,'babel.config.js'));
      return {code:transform(source,filename)};
    };
  `);
  // Each build is a separate CLI process, so no in-memory cache can mask a miss.
  function build(flag='--babel',flavor='one',workers='1') {
    const log = execFileSync(process.execPath,[require.resolve('../bundle/cli.cjs'),
      'index.js','--root',root,'--workers',workers,flag,'--out',out],{
      encoding:'utf8',env:{...process.env,RATTLEPACK_CACHE_DIR:path.join(dir,'cache'),APP_FLAVOR:flavor},
    });
    const code = fs.readFileSync(out,'utf8');
    const ctx = {};
    vm.runInNewContext(code,ctx);
    return {...JSON.parse(log),code,answer:ctx.answer};
  }
  return {root,put,build};
}

test('Babel disk hits survive process exit and invalidate on config, required plugin and environment changes',t=>{
  const {put,build} = fixture(t);
  put('index.js','globalThis.answer=TARGET');
  const config = prefix=>`const plugin=require('./plugin.cjs');
    module.exports=src=>src.replace('TARGET',JSON.stringify('${prefix}'+plugin()+process.env.APP_FLAVOR));`;
  put('babel.config.js',config('a'));
  put('plugin.cjs','module.exports=()=>"x"');
  const cold = build();
  assert.equal(cold.answer,'axone');
  assert.equal(cold.transformed,1);
  const warm = build();
  assert.equal(warm.transformed,0);
  assert.equal(warm.code,cold.code);
  put('babel.config.js',config('b'));
  assert.equal(build().answer,'bxone');
  put('plugin.cjs','module.exports=()=>"y"');
  assert.equal(build().answer,'byone');
  assert.equal(build('--babel','two').answer,'bytwo');
  assert.equal(build('--babel','two').transformed,0);
});

test('Worklets reuse the disk cache and recover after a generated file is removed',t=>{
  const {root,put,build} = fixture(t);
  const pkg = 'node_modules/react-native-worklets';
  const generated = pkg+'/.worklets/10372808092507.js';
  put(pkg+'/package.json','{}');
  put(pkg+'/bundleMode/polyfills/prepareBundleMode.js','globalThis.ready=true;');
  put('index.js','globalThis.answer=globalThis.ready && require("react-native-worklets/.worklets/10372808092507.js")');
  put('babel.config.js',`
    const fs=require('node:fs'), path=require('node:path');
    module.exports=(source,filename)=>{
      if (filename===path.join(__dirname,'index.js')) {
        const target=path.join(__dirname,'${generated}');
        fs.mkdirSync(path.dirname(target),{recursive:true});
        fs.writeFileSync(target,'module.exports=42');
      }
      return source;
    };
  `);
  const cold = build('--worklets');
  assert.equal(cold.answer,42);
  const warm = build('--worklets');
  assert.equal(warm.transformed,0);
  assert.equal(warm.code,cold.code);
  fs.unlinkSync(path.join(root,generated));
  const recovered = build('--worklets');
  assert.equal(recovered.answer,42);
  assert.equal(recovered.code,cold.code);
  assert.ok(fs.existsSync(path.join(root,generated)));
});

test('A build can replay although it added worklets while resolvers listed their directory',t=>{
  const {put,build} = fixture(t);
  const pkg = 'node_modules/react-native-worklets', worklet = id=>'require("react-native-worklets/.worklets/'+id+'.js")';
  put(pkg+'/package.json','{}');
  put(pkg+'/bundleMode/polyfills/prepareBundleMode.js','');
  // The resolver for `a` lists the directory before 222 exists, the other one after.
  put('index.js','globalThis.answer=require("./a/early")+require("./a/late")+require("./b/last")');
  put('a/early.js','module.exports='+worklet(111));
  put('a/late.js','module.exports='+worklet(222));
  put('b/last.js','module.exports='+worklet(222));
  put('babel.config.js',`
    const fs=require('node:fs'), path=require('node:path');
    const dir=path.join(__dirname,'${pkg}/.worklets');
    const pause=ms=>Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
    const write=(id,value)=>fs.writeFileSync(path.join(dir,id+'.js'),'module.exports='+value);
    module.exports=(source,filename)=>{
      const name=path.basename(filename);
      if (name==='early.js') { fs.mkdirSync(dir,{recursive:true}); write(111,1); }
      if (name==='late.js') { pause(700); write(222,20); }
      if (name==='last.js') { while (!fs.existsSync(dir+'/222.js')) pause(20); pause(200); }
      return source;
    };
  `);
  const cold = build('--worklets','one','2');
  assert.equal(cold.answer,41);
  const warm = build('--worklets','one','2');
  assert.equal(warm.code,cold.code);
  assert.equal(warm.timings.replay,true);
});

test('Metro #1902: plugin data files and source changes invalidate the right transforms',t=>{
  const {put,build} = fixture(t);
  put('index.js','globalThis.answer=require("./value")+TARGET');
  put('value.js','module.exports=1');
  put('data.txt','40');
  put('babel.config.js',`
    const fs=require('node:fs');
    module.exports=src=>src.replace('TARGET',fs.readFileSync(__dirname+'/data.txt','utf8'));
  `);
  assert.equal(build().answer,41);
  assert.equal(build().transformed,0);
  put('data.txt','41');
  assert.equal(build().answer,42);
  put('value.js','module.exports=2');
  const result=build();
  assert.equal(result.answer,43);
  assert.equal(result.transformed,1);
});

test('Metro #2419: a conditional var remains undefined when the assignment is skipped',t=>{
  const {put,build}=fixture(t);
  put('babel.config.js','module.exports=src=>src');
  put('index.js',`
    function choose(set,read) {
      if (set) {var enabled=true}
      if (read) return enabled ? 'on':'off';
    }
    globalThis.answer=choose(false,true)
  `);
  assert.equal(build().answer,'off');
  assert.equal(build().answer,'off');
});
