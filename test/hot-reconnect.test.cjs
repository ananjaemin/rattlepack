'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {setTimeout:delay} = require('node:timers/promises');
const {WebSocket} = require('ws');
const {start} = require('../hot/server.cjs');

const names = ['a','b','c'];
const source = value => 'globalThis.values.NAME = '+value+';\nmodule.hot.accept();\n';

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-reconnect-')));
  const cache = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(root,'.cache');
  t.after(()=>{
    if (cache===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = cache;
    fs.rmSync(root,{recursive:true,force:true});
  });
  const write = (name,text) => {
    const file = path.join(root,name+'.js');
    fs.writeFileSync(file,text.replace('NAME',name));
    return file;
  };
  fs.writeFileSync(path.join(root,'package.json'),'{}');
  for (const name of names) write(name,source(0));
  write('index','globalThis.values = {}; require("./a"); require("./b");\n');
  return {root,write};
}

// Runs the bundle and its real client. A reload starts over with a new context,
// and keeps asking while the server is away or cannot build.
function launch(port) {
  const app = {errors:[],loads:0,online:true,sockets:new Set()};
  let generation = 0;
  async function load() {
    const own = ++generation;
    app.loads++;
    app.context = null;
    app.drop();
    while (own === generation) {
      const response = await fetch('http://127.0.0.1:'+port+'/index.bundle?platform=ios').catch(()=>null);
      const code = response?.ok && await response.text().catch(()=>null);
      if (own !== generation) return;
      if (code) return run(code,own);
      await delay(5);
    }
  }
  function run(code,own) {
    app.errors = [];
    const alive = () => own === generation;
    const context = vm.createContext({console:{warn() {},error() {}},
      setTimeout:(action,ms)=>setTimeout(()=>{ if (alive()) action(); },ms/100),
      clearTimeout,
      ErrorUtils:{reportError:({message})=>app.errors.push(message)},
      WebSocket:class extends WebSocket {
        constructor(url) {
          if (!app.online) throw Error('offline');
          super(url);
          this.on('error',()=>{});
          app.sockets.add(this);
          this.on('close',()=>app.sockets.delete(this));
        }
      }});
    context.globalEvalWithSourceUrl = text => vm.runInContext(text,context);
    vm.runInContext(code,context);
    context.__rattleReload = load;
    context.__rattleClear = () => { app.errors = []; };
    app.context = context;
  }
  app.drop = () => { for (const socket of app.sockets) socket.terminate(); };
  app.close = () => { generation++; app.drop(); };
  app.load = load;
  return app;
}

async function until(check,message) {
  for (const end = Date.now()+10000; !check();) {
    assert.ok(Date.now() < end,message());
    await delay(5);
  }
}

test('an error that is fixed while the app is disconnected goes away',{timeout:20000},async t=>{
  t.mock.method(console,'error',()=>{});
  const {root,write} = project(t);
  const server = await start({root,port:0,watch:false,workers:1});
  t.after(()=>server.close());
  const app = launch(server.port);
  t.after(app.close);
  await app.load();
  const good = source(0);
  await server.change([write('a','const = ;')]);
  await until(()=>app.errors.length === 1,()=>'No error');
  app.online = false;
  app.drop();
  await server.change([write('a',good)]);
  app.online = true;
  await until(()=>app.errors.length === 0,()=>'The error stayed: '+app.errors);
  assert.equal(app.loads,1);
  await server.change([write('a','const = ;')]);
  await until(()=>app.errors.length === 1,()=>'No error');
  app.drop();
  await until(()=>app.sockets.size === 1 && [...app.sockets][0].readyState === 1,()=>'No connection');
  await delay(50);
  assert.equal(app.errors.length,1);
});

test('an app that loses the server ends up with the code on disk',{timeout:120000},async t=>{
  t.mock.method(console,'error',()=>{});
  const {root,write} = project(t);
  let seed = Number(process.env.RECONNECT_SEED ?? 1);
  const random = n => { seed = seed*48271%2147483647; return seed%n; };
  const options = {root,watch:false,workers:1};
  let server = await start({...options,port:0});
  const {port} = server;
  t.after(()=>server?.close());
  const app = launch(port);
  t.after(app.close);
  await app.load();
  const disk = {a:0,b:0}, log = [], work = new Set();
  let extra = false, updates = 0;
  const save = files => {
    if (!server) return;
    const task = server.change(files).finally(()=>work.delete(task));
    work.add(task);
  };
  const edit = name => {
    disk[name] = log.length+1;
    return write(name,source(disk[name]));
  };
  const imports = () => write('index','globalThis.values = {}; require("./a"); require("./b");'+(extra ? 'require("./c");' : '')+'\n');
  const steps = {
    edit:()=>save([edit(names[random(2)])]),
    both:()=>save([edit('a'),edit('b')]),
    break:()=>save([write(names[random(2)],'const = ;')]),
    undo:()=>save(['a','b'].map(name=>write(name,source(disk[name])))),
    imports() { extra = !extra; save([imports()]); },
    drop:()=>app.drop(),
    offline() { app.online = false; app.drop(); },
    online() { app.online = true; },
    async restart() {
      const old = server;
      server = null;
      await old?.close();
      if (random(2)) edit('a');
      server = await start({...options,port});
    },
  };
  const pick = ['edit','edit','edit','edit','both','break','undo','imports','drop','drop','offline','online','online'];
  for (let round = 0; round < 25; round++) {
    const loads = app.loads;
    for (let i = 0; i < 12; i++) {
      const step = random(40) ? pick[random(pick.length)] : 'restart';
      log.push(step);
      await steps[step]();
      if (random(3)) await delay(random(12));
    }
    app.online = true;
    steps.undo();
    await Promise.all(work);
    const expected = JSON.stringify(extra ? {...disk,c:0} : disk);
    const state = () => JSON.stringify(app.context?.values ?? null)+' '+app.errors.length;
    await until(()=>state() === expected+' 0',
      ()=>'Expected '+expected+', the app has '+state()+' after '+log.slice(-13).join(' '));
    if (app.loads === loads) updates++;
  }
  // Most rounds would pass with a reload for every edit too.
  assert.ok(updates > 0);
});

test('an edit that adds or removes an import keeps the app running',async t=>{
  const {root,write} = project(t);
  // The new module comes before this one, which has to keep its number.
  write('c','exports.name = "c";\n');
  write('b',source(0)+'require("./c");\n');
  const server = await start({root,port:0,workers:2,watch:false});
  t.after(()=>server.close());
  const app = launch(server.port);
  t.after(app.close);
  await app.load();
  await until(()=>[...app.sockets][0]?.readyState === 1,()=>'No connection');
  const value = async (text,expected,loads) => {
    await server.change([write('a',text)]);
    await until(()=>JSON.stringify(app.context?.values) === expected,()=>JSON.stringify(app.context?.values));
    assert.equal(app.loads,loads);
    assert.deepEqual(app.errors,[]);
  };
  const added = 'globalThis.values.a = require("./new").count;\nmodule.hot.accept();\n';
  const count = 'globalThis.values.new = exports.count = (globalThis.values.new ?? 0)+1;\n';
  write('new',count);
  await value(added,'{"a":1,"b":0,"new":1}',1);
  await value(source(5),'{"a":5,"b":0,"new":1}',1);
  // It does not run again.
  await value(added,'{"a":1,"b":0,"new":1}',1);
  await value(source(6),'{"a":6,"b":0,"new":1}',1);
  write('new',count.replace('+1','+7'));
  await value(added,'{"new":7,"a":7,"b":0}',2);
  const bundle = await (await fetch('http://localhost:'+server.port+'/index.bundle?platform=ios')).text();
  const name = bundle.match(/sourceMappingURL=(.*)/g).at(-1).slice(17);
  assert.deepEqual((await (await fetch(name)).json()).sections.flatMap(({map})=>map.sources).sort(),
    ['a','b','c','index','new'].map(file=>'/[metro-project]/'+file+'.js'));
  // The numbers of this session are not the ones a new server starts with. A
  // build only stays in the cache if its files are older than the build.
  await delay(20);
  await server.change([path.join(root,'package.json')]);
  await server.close();
  const next = await start({root,port:0,workers:2,watch:false});
  t.after(()=>next.close());
  const fresh = launch(next.port);
  t.after(fresh.close);
  await fresh.load();
  assert.equal(JSON.stringify(fresh.context.values),'{"new":7,"a":7,"b":0}');
  await until(()=>[...fresh.sockets][0]?.readyState === 1,()=>'No connection');
  await next.change([write('b','globalThis.values.b = require("./c").name;\nmodule.hot.accept();\n')]);
  await until(()=>fresh.context.values.b !== 0,()=>'No update');
  assert.equal(fresh.context.values.b,'c');
  assert.equal(fresh.loads,1);
});

test('a long session does not collect watchers, sockets or workers',{timeout:120000},async t=>{
  t.mock.method(console,'error',()=>{});
  const {root,write} = project(t);
  const handles = async () => {
    await delay(100);
    return process.getActiveResourcesInfo().filter(name=>name !== 'Timeout').length;
  };
  const before = await handles();
  const server = await start({root,port:0,workers:2});
  const app = launch(server.port);
  t.after(app.close);
  const round = async value => {
    for (const text of [source(value),'const = ;',source(value+1)]) await server.change([write('a',text)]);
    write('index','globalThis.values = {}; require("./a");'+(value%4 ? 'require("./b");' : 'require("./c");'));
    await server.change([path.join(root,'index.js')]);
    await app.load();
    await until(()=>app.sockets.size === 1 && [...app.sockets][0].readyState === 1,()=>'No connection');
  };
  for (let i = 1; i <= 4; i++) await round(i*2);
  const early = await handles();
  for (let i = 5; i <= 14; i++) await round(i*2);
  const late = await handles();
  assert.ok(late <= early+2,early+' handles became '+late);
  app.close();
  await server.close();
  const after = await handles();
  assert.ok(after <= before+1,before+' handles before, '+after+' after');
});
