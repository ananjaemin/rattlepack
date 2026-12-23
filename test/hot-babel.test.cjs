'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {WebSocket} = require('ws');
const {start} = require('../hot/server.cjs');
const {transformWorker} = require('../hot/worker.cjs');

const worklets = 'node_modules/react-native-worklets';

async function fixture(t,files,options={babel:true}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-hot-babel-')));
  const cache = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(dir,'cache');
  const root = path.join(dir,'app');
  const put = (name,text) => {
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
    return file;
  };
  put('package.json','{}');
  put('node_modules/@babel/core/index.js',`
    const path = require('node:path');
    exports.parseSync = ()=>({program:{body:[]}});
    exports.transformFromAstSync = (ast,source,{root,filename})=>
      ({code:require(path.join(root,'babel.config.js'))(source,filename)});
  `);
  for (const [name,text] of Object.entries(files)) put(name,text);
  const server = await start({root,port:0,watch:false,workers:1,...options});
  t.after(async ()=>{
    await server.close();
    if (cache===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = cache;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  const host = '127.0.0.1:'+server.port;
  const bundle = async () => (await fetch('http://'+host+'/index.bundle?platform=ios')).text();
  const code = await bundle();
  const revision = code.match(/"revision":"([^"]+)"/)[1];
  const socket = new WebSocket('ws://'+host+'/rattle-hot?platform=ios&entry=index.js&revision='+revision);
  const messages = [];
  socket.on('message',data=>messages.push(JSON.parse(data)));
  await once(socket,'open');
  // Saves the files and returns what the app is told.
  const save = async changes => {
    messages.length = 0;
    await server.change(Object.entries(changes).map(([name,text])=>put(name,text)));
    await new Promise(resolve=>setTimeout(resolve,50));
    return messages;
  };
  return {root,put,code,bundle,save};
}

test('the dev server runs the Babel config on the first build and on every edit',async t=>{
  const config = suffix => `
    const fs = require('node:fs');
    module.exports = source => source.replaceAll('TARGET',JSON.stringify(
      fs.readFileSync(__dirname+'/value.txt','utf8')+'${suffix}'));`;
  const {root,code,bundle,save} = await fixture(t,{
    'babel.config.js':config('!'),'value.txt':'one',
    'index.js':'require("./app")','app.js':'exports.text = TARGET'});
  assert.match(code,/"one!"/);

  let [message,...rest] = await save({'app.js':'exports.text = "edited " + TARGET'});
  assert.equal(message.type,'update');
  assert.deepEqual(rest,[]);
  assert.equal(message.modules.length,1);
  assert.match(message.modules[0][1],/one!/);

  // Neither the config nor a file that it reads is in the graph.
  [message] = await save({'babel.config.js':config('?')});
  assert.equal(message.type,'update');
  assert.match(message.modules[0][1],/one\?/);
  [message] = await save({'value.txt':'two'});
  assert.match(message.modules[0][1],/two\?/);
  [message] = await save({'app.js':'exports.text = "again " + TARGET'});
  assert.match(message.modules[0][1],/again .*two\?/);

  const app = path.join(root,'app.js');
  [message] = await save({'app.js':'\nexports.text = ((;'});
  assert.equal(message.type,'error');
  assert.ok(message.message.startsWith('SyntaxError: '+app+': Unexpected token `;` (2:17)'),message.message);
  // A changed config takes the full build, which reports errors the same way.
  [message] = await save({'babel.config.js':config('.'),'app.js':'\n\nexports.text = ((;'});
  assert.ok(message.message.startsWith('SyntaxError: '+app+': Unexpected token `;` (3:17)'),message.message);
  [message] = await save({'app.js':'exports.text = "fixed " + TARGET'});
  assert.equal(message.type,'update');
  assert.match(message.modules[0][1],/fixed .*two\./);
  assert.match(await bundle(),/fixed .*two\./);
});

test('in bundle mode an app update cannot reach the code of a worklet, so that reloads',async t=>{
  const generated = worklets+'/.worklets/10372808092507.js';
  const {code,save} = await fixture(t,{
    [worklets+'/package.json']:'{}',
    [worklets+'/bundleMode/polyfills/prepareBundleMode.js']:'globalThis.prepared = true;',
    [generated]:'module.exports = require("../../../shared").value',
    'babel.config.js':'module.exports = source => source',
    'polyfill.js':'globalThis.polyfilled = true;',
    'index.js':`globalThis.started = true; require("./screen"); require("react-native-worklets/.worklets/10372808092507.js")`,
    'screen.js':'exports.title = 1','shared.js':'exports.value = 1',
  },{worklets:true,polyfills:['./polyfill.js']});

  // Worklets hides __r while its runtimes load the bundle.
  const worklet = vm.createContext({__RUNTIME_KIND:2});
  vm.runInContext(`Object.defineProperty(globalThis,'__r',{configurable:true,get:()=>()=>{},set:value=>{this.kept = value}})`,worklet);
  vm.runInContext(code,worklet);
  assert.equal(worklet.prepared,true);
  assert.equal(worklet.polyfilled,true);
  assert.equal(worklet.started,undefined);
  assert.equal(worklet.__rattleApply,undefined);

  assert.equal((await save({'screen.js':'exports.title = 2'}))[0].type,'update');
  assert.equal((await save({'shared.js':'exports.value = 2'}))[0].type,'reload');
});

test('edits go through a worker that has the configuration loaded',async t=>{
  const {root,save} = await fixture(t,{'babel.config.js':`
    require('node:fs').appendFileSync(__dirname+'/loads','.');
    module.exports = source => source;
  `,'index.js':"require('./a')",'a.js':'exports.value = 1'});
  const loads = () => fs.readFileSync(path.join(root,'loads'),'utf8');
  assert.equal(loads(),'.');
  assert.equal((await save({'a.js':'exports.value = 2'}))[0].type,'update');
  assert.equal(loads(),'.');
});

test('a transform worker that stopped is replaced',async t=>{
  const {root} = await fixture(t,{'babel.config.js':`module.exports = source => {
    if (source==='stop') process.exit();
    if (source==='later') setTimeout(()=>{ throw Error('late'); });
    return source;
  }`,'index.js':''});
  const worker = transformWorker({root,dev:true,platform:'ios',babel:true});
  t.after(()=>worker.close());
  const run = source => worker.transform(path.join(root,'index.js'),source);
  await assert.rejects(run('stop'),/The transform worker stopped/);
  assert.match((await run('a()')).code,/a\(\)/);
  // The error can arrive before the answer, or during the next request.
  const late = error=>assert.match(error.message,/late/);
  await run('later').catch(late);
  await new Promise(resolve=>setTimeout(resolve,100));
  const next = await run('b()').catch(error=>{
    late(error);
    return run('b()');
  });
  assert.match(next.code,/b\(\)/);
});

test('app components get the React Refresh plugin of React Native in development',async t=>{
  const {root,put} = await fixture(t,{'babel.config.js':'module.exports = source => source','index.js':''});
  put('node_modules/react-native/package.json','{}');
  const plugin = put('node_modules/react-native/node_modules/react-refresh/babel.js','');
  put('node_modules/@babel/core/index.js',`
    exports.parseSync = ()=>({program:{body:[]}});
    exports.transformFromAstSync = (ast,source,{plugins})=>({code:'use('+JSON.stringify(plugins ?? [])+')'});
  `);
  const run = (name,dev) => require('../standalone/babel.cjs')
    .transform('',path.join(root,name),{root,dev,platform:'ios'}).code.includes(plugin);
  assert.equal(run('app.js',true),true);
  assert.equal(run('app.js',false),false);
  assert.equal(run('node_modules/lib/index.js',true),false);
});
