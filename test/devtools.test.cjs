'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter,once} = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {WebSocket} = require('ws');
const {decode} = require('@jridgewell/sourcemap-codec');
const {start} = require('../hot/server.cjs');
const {listen} = require('../hot/transport.cjs');
const {listenForKeys} = require('../hot/keys.cjs');
const {createDevTools} = require('../hot/devtools.cjs');
const {sourceFiles,contents} = require('../bundle/sources.cjs');

function project(t,files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-devtools-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const put = (name,text) => {
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
    return file;
  };
  put('package.json','{}');
  for (const [name,text] of Object.entries(files)) put(name,text);
  return {root,put};
}

async function serve(t,files) {
  const {root,put} = project(t,files);
  const cache = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(root,'.cache');
  const server = await start({root,port:0,watch:false,workers:1});
  t.after(async ()=>{
    await server.close();
    if (cache===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = cache;
  });
  const origin = 'http://127.0.0.1:'+server.port;
  const text = async url => {
    const response = await fetch(url);
    assert.equal(response.status,200,url);
    return response.text();
  };
  return {origin,text,load:()=>text(origin+'/index.bundle?platform=ios&dev=true'),
    save:(name,source)=>server.change([put(name,source)])};
}

// What a debugger reads from the code that the app evaluated.
function addresses(code) {
  return ['sourceURL','sourceMappingURL'].map(name=>code.match(new RegExp('^//# '+name+'=(.+)$','m'))?.[1]);
}

// The code from the original position on, or null when the map lacks the file.
function generated(code,map,name,needle) {
  const section = map.sections.find(({map})=>map.sources.includes(name));
  if (!section) return null;
  const source = section.map.sources.indexOf(name), before = section.map.sourcesContent[source].split(needle)[0].split('\n');
  const line = before.length-1, column = before.at(-1).length;
  const rows = decode(section.map.mappings);
  const row = rows.findIndex(row=>row.some(s=>s[1]===source && s[2]===line && s[3]===column));
  assert.notEqual(row,-1,'No position for '+needle);
  const [start] = rows[row].find(s=>s[1]===source && s[2]===line && s[3]===column);
  return code.split('\n')[section.offset.line+row].slice(start);
}

function get(port,path,headers) {
  return new Promise((resolve,reject)=>{
    http.get({hostname:'127.0.0.1',port,path,headers},response=>{
      response.resume().on('end',()=>resolve(response.statusCode));
    }).on('error',reject);
  });
}

const app = text => `import {twice} from 'lib';
type Props = {value: number};

export const view = (props: Props) => {
  const text = twice(${text});
  return text;
};
module.hot.accept();
`;

test('the debugger gets the code and the map of what the app runs',async t=>{
  const {origin,text,load,save} = await serve(t,{'index.js':'globalThis.app = require("./app"); require("./other");',
    'other.js':'globalThis.other = 1;\n','app.ts':app('"first"'),
    'node_modules/lib/index.js':'export function twice(a) {\n  return a + a;\n}\n'});
  const first = await load();
  const [url,mapUrl] = addresses(first);
  assert.equal(await text(url),first);
  const map = JSON.parse(await text(mapUrl));
  assert.match(generated(first,map,'/[metro-project]/app.ts','"first"'),/^"first"/);
  assert.match(generated(first,map,'/[metro-project]/node_modules/lib/index.js','a + a'),/^a ?\+ ?a/);
  for (const {map:{sources,ignoreList}} of map.sections)
    assert.deepEqual(ignoreList,sources[0].includes('node_modules') ? [0] : []);

  // The app evaluates an update under an address where the debugger finds the same text.
  const socket = new WebSocket(origin.replace('http','ws')+'/rattle-hot?platform=ios&entry=index.js&revision='+
    new URL(url).searchParams.get('revision'));
  await once(socket,'open');
  const message = once(socket,'message');
  await save('app.ts','export const more = () => {\n  return 1;\n};\n'+app('"second"'));
  const update = JSON.parse((await message)[0]);
  socket.terminate();
  const evaluated = [];
  const ctx = vm.createContext({WebSocket:class {},setTimeout() {}});
  ctx.globalEvalWithSourceUrl = (code,address)=>{ evaluated.push([code,address]); return vm.runInContext(code,ctx); };
  vm.runInContext(first,ctx);
  assert.equal(ctx.__rattleApply(update,origin+'/rattle-hot/'+update.revision+'/'),true);
  const [[code,address]] = evaluated;
  assert.equal(await text(address),code);
  const updated = JSON.parse(await text(addresses(code)[1]));
  assert.match(generated(code,updated,'/[metro-project]/app.ts','"second"'),/^"second"/);

  // A reload after the edit still finds the edited file, on its new lines.
  const second = await load();
  const again = addresses(second);
  assert.notEqual(again[0],url);
  assert.match(generated(second,JSON.parse(await text(again[1])),'/[metro-project]/app.ts','"second"'),/^"second"/);

  // Another app can still run the first bundle. The map leaves out what changed.
  assert.equal(await text(url),first);
  const old = JSON.parse(await text(mapUrl));
  assert.equal(generated(first,old,'/[metro-project]/app.ts','"second"'),null);
  assert.match(generated(first,old,'/[metro-project]/other.js','globalThis'),/^globalThis\.other/);
  const lineNumber = first.split('\n').findIndex(line=>line.includes('globalThis.other'))+1;
  assert.notEqual(second.split('\n')[lineNumber-1],first.split('\n')[lineNumber-1]);
  const {stack:[frame]} = await (await fetch(origin+'/symbolicate',{method:'POST',
    body:JSON.stringify({stack:[{file:url,lineNumber,column:0}]})})).json();
  assert.deepEqual([path.basename(frame.file),frame.lineNumber],['other.js',1]);
  assert.equal((await fetch(mapUrl.replace(/revision=.*/,'revision=gone'))).status,404);
  assert.equal((await fetch(origin+'/rattle-hot/gone/1.js')).status,404);
});

test('only the last bundles of a platform are kept',async t=>{
  const {text,load,save} = await serve(t,{'index.js':'globalThis.a = 0;'});
  const urls = [];
  for (let i = 1; i <= 5; i++) {
    urls.push(addresses(await load())[0]);
    await save('index.js','globalThis.a = '+i+';');
  }
  assert.equal(new Set(urls).size,5);
  assert.equal((await fetch(urls[0])).status,404);
  assert.match(await text(urls[1]),/globalThis\.a = 1/);
});

test('a map can name the file that a generated file comes from',t=>{
  const {root} = project(t,{'node_modules/.worklets/1.js':'generated','node_modules/lib/Zoom.ts':'original'});
  const files = sourceFiles(path.join(root,'node_modules/.worklets/1.js'),{sources:['1.js','../lib/Zoom.ts','../gone.ts']});
  assert.deepEqual(files.map(file=>path.relative(root,file)),
    ['node_modules/.worklets/1.js','node_modules/lib/Zoom.ts','node_modules/gone.ts']);
  assert.deepEqual(files.map(contents),['generated','original',null]);
});

const middleware = `const {WebSocketServer} = require('ws');
exports.createDevMiddleware = ({serverBaseUrl}) => ({
  middleware(req,res,next) { if (req.url.startsWith('/json')) next(); else res.end(serverBaseUrl); },
  websocketEndpoints: {'/inspector/device': new WebSocketServer({noServer:true}).on('connection',ws=>ws.send('hello'))},
});`;

test('a browser can open the debugger and nothing else',{timeout:10000},async t=>{
  const {root} = project(t,{'node_modules/react-native/package.json':'{"name":"react-native"}',
    'node_modules/@react-native/community-cli-plugin/package.json':'{"name":"@react-native/community-cli-plugin"}',
    'node_modules/@react-native/dev-middleware/index.js':middleware});
  fs.symlinkSync(path.dirname(require.resolve('ws/package.json')),path.join(root,'node_modules/ws'));
  const {port,close} = await listen({port:0,getDevTools:createDevTools(root),getBundle:()=>({code:'',revision:1}),
    getScript:()=>'script',getMap:()=>'{}'});
  t.after(close);
  const status = (path,site,origin) => get(port,path,{...site && {'Sec-Fetch-Site':site},...origin && {Origin:origin}});
  const page = '/debugger-frontend/rn_fusebox.html', script = '/rattle-hot/a/1.js', map = '/index.map?platform=ios&revision=a';
  const response = await fetch('http://127.0.0.1:'+port+page);
  assert.equal(await response.text(),'http://localhost:'+port);
  assert.equal(await status('/json/list'),404);
  for (const [site,expected] of [[undefined,200],['same-origin',200],['none',403],['same-site',403],['cross-site',403]]) {
    assert.equal(await status(page,site),site==='none' ? 200 : expected,site);
    assert.equal(await status(script,site),expected,site);
    assert.equal(await status(map,site),expected,site);
  }
  for (const url of [page,script,map]) assert.equal(await status(url,undefined,'http://external.test'),403);

  const device = 'ws://127.0.0.1:'+port+'/inspector/device';
  const [hello] = await once(new WebSocket(device),'message');
  assert.equal(String(hello),'hello');
  await once(new WebSocket(device,{origin:'http://external.test'}),'error');
});

test('a project without the debugger still has a server',async t=>{
  const {root} = project(t,{});
  const {port,close} = await listen({port:0,getDevTools:createDevTools(root)});
  t.after(close);
  assert.equal(await get(port,'/json/list'),404);
  assert.equal(await get(port,'/status'),200);
});

test('commands reach every connected app',{timeout:5000},async t=>{
  const {port,send,close} = await listen({port:0});
  t.after(close);
  assert.equal(send('reload'),0);
  const apps = [1,2].map(()=>new WebSocket('ws://127.0.0.1:'+port+'/message'));
  await Promise.all(apps.map(app=>once(app,'open')));
  const received = apps.map(app=>once(app,'message'));
  assert.equal(send('devMenu'),2);
  for (const [data] of await Promise.all(received)) assert.deepEqual(JSON.parse(data),{version:2,method:'devMenu'});
  await once(new WebSocket('ws://127.0.0.1:'+port+'/message',{origin:'http://external.test'}),'error');
});

test('keys reload the app, open its menu and choose what to debug',async()=>{
  const input = Object.assign(new EventEmitter(),{isTTY:true,raw:null,
    setRawMode(raw) { this.raw = raw; },resume() { return this; },pause() { return this; }});
  const lines = [], sent = [], opened = [];
  let connected = 1, stopped = 0, targets = [];
  const keys = listenForKeys({port:8081,input,log:line=>lines.push(line),stop:()=>stopped++,
    send(method) { sent.push(method); return connected; },
    async fetch(url,{method}={}) {
      if (method==='POST') opened.push(new URL(url).searchParams.get('target'));
      return {ok:true,status:200,json:async()=>targets};
    }});
  const press = async key => { input.emit('data',key); await new Promise(setImmediate); return lines.at(-1); };
  assert.equal(input.raw,true);
  assert.match(lines[0],/^Press r /);
  assert.match(await press('r'),/Reloading/);
  assert.match(await press('d'),/dev menu/);
  assert.deepEqual(sent,['reload','devMenu']);
  connected = 0;
  assert.equal(await press('r'),'No app is connected');
  assert.match(await press('j'),/^No app is connected/);
  targets = [{id:'a&1',title:'App (iPhone)'}];
  await press('j');
  assert.deepEqual(opened,['a&1']);
  targets.push({id:'b',title:'App (Pixel)'});
  assert.match(await press('j'),/1 {2}App \(iPhone\)\n {2}2 {2}App \(Pixel\)$/);
  await press('2');
  await press('1');
  assert.deepEqual(opened,['a&1','b']);
  await press('\x03');
  assert.equal(stopped,1);
  keys.close();
  assert.equal(input.raw,false);
  assert.equal(input.listenerCount('data'),0);
  const count = lines.length;
  listenForKeys({input:{isTTY:false},log:line=>lines.push(line)}).close();
  assert.equal(lines.length,count);
});
