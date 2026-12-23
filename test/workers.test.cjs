'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {EventEmitter} = require('node:events');
const {discover} = require('../graph/index.cjs');
const {bundle} = require('../bundle/index.cjs');
const workersFor = require('../standalone/workers.cjs');
const {cached} = require('../standalone/cache.cjs');

function folder(t,files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-workers-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for (const [name,source] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
    fs.writeFileSync(path.join(root,name),source);
  }
  return root;
}

// Discovers modules named special and plain, and returns what each worker got.
// The first worker is slower than the others.
async function share(t,special,plain) {
  const names = [...Array.from({length:special},(_,i)=>'special'+i),...Array.from({length:plain},(_,i)=>'plain'+i)];
  const root = folder(t,{'index.js':'',...Object.fromEntries(names.map(name=>[name+'.js','']))});
  const workers = [], got = new Map();
  let kept;
  const found = await discover(path.join(root,'index.js'),'ios',4,null,{parsed:0,reused:0},null,{
    observe() {},save() {},
    prepare:file=>({source:file}),
    tool:file=>file.includes('special') ? 'babel' : undefined,
    keep(worker) { kept = worker; },
    worker() {
      const worker = new EventEmitter(), files = [], delay = workers.length ? 2 : 10;
      got.set(worker,files);
      workers.push(files);
      worker.terminate = async()=>{};
      worker.postMessage = ({path:file})=>{
        files.push(path.basename(file,'.js'));
        const requests = file.endsWith('index.js') ? names : [];
        setTimeout(()=>worker.emit('message',{path:file,output:{dependencies:requests.map(name=>({request:'./'+name,mode:'require'}))}}),delay);
      };
      return worker;
    },
  });
  assert.equal(found.size,names.length+1);
  assert.deepEqual(workers.flat().sort(),['index',...names].sort());
  const loaded = workers.filter(files=>files.some(name=>name.startsWith('special')));
  return {loaded:loaded.length,workers,kept:got.get(kept)};
}

test('few files for Babel stay on one worker, and many use every worker',async t=>{
  const few = await share(t,6,40);
  assert.equal(few.loaded,1);
  // Edits continue on the worker that has Babel loaded.
  assert.ok(few.kept.some(name=>name.startsWith('special')));
  const many = await share(t,80,0);
  assert.equal(many.loaded,4);
  // And not on a slow one.
  assert.ok(many.workers[0].length>1);
  assert.equal(many.kept.length,Math.max(...many.workers.map(files=>files.length)));
  assert.equal((await share(t,0,10)).loaded,0);
});

test('a package without require() imports what it names, and requires what the compiler adds',async t=>{
  const both = name=>({['node_modules/'+name+'/package.json']:JSON.stringify({name,exports:{
    '.':{import:'./esm.js',require:'./cjs.js'},'./jsx-runtime':{import:'./esm.js',require:'./cjs.js'}}}),
    ['node_modules/'+name+'/esm.js']:'export const jsx = type=>type+" import"; export default "import";',
    ['node_modules/'+name+'/cjs.js']:'exports.jsx = type=>type+" require"; exports.default = "require"; exports.__esModule = true;'});
  const root = folder(t,{'package.json':'{}',...both('dual'),...both('react'),
    'node_modules/view/package.json':'{"name":"view","main":"index.jsx"}',
    'node_modules/view/index.jsx':'import name from "dual"; export {default as again} from "dual"; export {name}; export const element = <a/>;',
    'index.js':'globalThis.result = require("view");'});
  for (const minify of [false,true]) {
    const context = {};
    vm.runInNewContext((await bundle({root,minify,workers:1,cacheDir:path.join(root,'.cache')})).code,context);
    const {name,again,element} = context.result;
    assert.deepEqual([name,again,element],['import','import','a require']);
  }
});

test('a build takes the workers that started before it and leaves none behind',async t=>{
  const root = folder(t,{'package.json':'{}','index.js':'globalThis.result = 1;','broken.js':'let = ;'});
  const workers = ()=>process.getActiveResourcesInfo().filter(name=>name==='MessagePort').length;
  const before = workers();
  const build = entry=>bundle({root,entry,workers:2,cacheDir:path.join(root,'.cache')});
  assert.equal(cached(root,undefined,path.join(root,'.cache')),false);
  const {code} = await build('index.js');
  assert.equal(cached(root,undefined,path.join(root,'.cache')),true);
  assert.equal(cached(root,{platform:'ios',dev:true},path.join(root,'.cache')),false);
  assert.equal(cached(path.dirname(root),undefined,path.join(root,'.cache')),false);
  fs.rmSync(path.join(root,'.cache'),{recursive:true});
  workersFor.prepare(3);
  assert.equal((await build('index.js')).code,code);
  workersFor.prepare(3);
  await assert.rejects(build('broken.js'),/broken\.js/);
  for (let i = 0; i<100 && workers()>before; i++) await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(workers(),before);
});
