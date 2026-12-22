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
const {codeFrame} = require('../hot/errors.cjs');

function project(t,files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-errors-')));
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

async function serve(t,files,options) {
  const {root,put} = project(t,files);
  const cache = process.env.RATTLEPACK_CACHE_DIR;
  process.env.RATTLEPACK_CACHE_DIR = path.join(root,'.cache');
  const server = await start({root,port:0,watch:false,workers:1,...options});
  t.after(async ()=>{
    await server.close();
    if (cache===undefined) delete process.env.RATTLEPACK_CACHE_DIR;
    else process.env.RATTLEPACK_CACHE_DIR = cache;
  });
  const origin = 'http://127.0.0.1:'+server.port, url = origin+'/index.bundle?platform=ios&dev=true';
  const symbolicate = async body => {
    const response = await fetch(origin+'/symbolicate',{method:'POST',body:JSON.stringify(body)});
    return response.ok ? response.json() : response.status;
  };
  const save = changes => server.change(Object.entries(changes).map(([name,text])=>put(name,text)));
  return {root,origin,url,symbolicate,save};
}

async function connect(origin,code) {
  const revision = code.match(/"revision":"([^"]+)"/)[1];
  const socket = new WebSocket(origin.replace('http','ws')+'/rattle-hot?platform=ios&entry=index.js&revision='+revision);
  const messages = [];
  socket.on('message',data=>messages.push(JSON.parse(data)));
  await once(socket,'open');
  return async () => {
    if (!messages.length) await once(socket,'message');
    return messages.shift();
  };
}

test('every build error starts with the file and, when it is known, the position',async t=>{
  const {root,put} = project(t,{'node_modules/lib/package.json':'{}'});
  const cases = [
    ['a.ts','export const a = 1;\nexport const b: = 2;','2:17 Unexpected token'],
    ['a.js','// hi\nexport default () => {\n  return (<View>;\n}',"4:2 'JSX text' expected"],
    ['a.js','// import x from "./nope";\nimport x from "./nope";\nexport default x','2:15 Cannot resolve "./nope"\n2 | import x'],
    ['a.js','\nmodule.exports = {image: require("./x.png")};','2:34 Cannot resolve "./x.png"'],
    ['a.json','{\n  "a": 1,\n  "b":}','3:7 '],
    ['a.json','{"a": 1,}',null],
    ['node_modules/lib/index.js','var a = ;','1:9 '],
  ];
  for (const [name,source,expected] of cases) {
    const file = put(name,source);
    put('index.js','require("'+(name.startsWith('node_modules') ? 'lib' : './'+name)+'")');
    await assert.rejects(bundle({root,entry:'index.js',dev:true,workers:1,cacheDir:false}),({message})=>{
      assert.ok(message.startsWith(file+(expected === null ? ': ' : ':'+expected)),message);
      return true;
    });
    fs.rmSync(file);
  }
});

test('a code frame marks the position and shortens long lines',()=>{
  assert.equal(codeFrame('a\n\tb c\nd',2,3),'  1 | a\n> 2 | \tb c\n    | \t  ^\n  3 | d');
  const [line,marker] = codeFrame('x'.repeat(5000)+'!',1,5000).split('\n');
  assert.ok(line.length < 260);
  assert.equal(line[marker.indexOf('^')],'!');
});

test('a failed first build answers with JSON that React Native can show',async t=>{
  const {root,url,save} = await serve(t,{'index.js':'const a = 1;\nconst b = = 2;'});
  t.mock.method(console,'error',()=>{});
  const response = await fetch(url);
  assert.equal(response.status,500);
  const {message,filename,lineNumber,errors} = await response.json();
  assert.equal(filename,path.join(root,'index.js'));
  assert.equal(lineNumber,2);
  assert.match(message,/index\.js:2:11\n.*\n\n {2}1 \| const a = 1;\n> 2 \| const b = = 2;\n {4}\| {11}\^/);
  assert.equal(errors[0].filename,filename);
  await save({'index.js':'globalThis.ok = 1'});
  assert.equal((await fetch(url)).status,200);
});

test('the app shows a build error until the code builds again, also after a reload',async t=>{
  const good = 'export const a = 1;\n';
  const {root,origin,url,save} = await serve(t,{'index.js':'require("./app")','app.ts':good});
  t.mock.method(console,'error',()=>{});
  const next = await connect(origin,await (await fetch(url)).text());
  // The expression LogBox uses.
  const format = /^(?:TransformError )?(?:SyntaxError: |ReferenceError: )(.*): (.*) \((\d+):(\d+)\)\n\n([\s\S]+)/;
  await save({'app.ts':good+'import x from "./a: b";\nx();'});
  const {type,message} = await next();
  assert.equal(type,'error');
  const [,file,text,line,column,frame] = message.match(format);
  assert.deepEqual([file,line,column],[path.join(root,'app.ts'),'2','14']);
  assert.match(text,/^Cannot resolve "\.\/a:\sb"$/);
  assert.match(frame,/^> 2 \| import x/m);

  const reloaded = await connect(origin,await (await fetch(url)).text());
  assert.equal((await reloaded()).message,message);

  await save({'app.ts':good});
  for (const read of [next,reloaded]) assert.equal((await read()).type,'clear');
  const late = await connect(origin,await (await fetch(url)).text());
  await save({'app.ts':'export const a = 2;\n'});
  assert.equal((await late()).type,'update');
});

test('symbolicate finds the source of code in the bundle and in updates',async t=>{
  const source = `import {helper} from 'lib';
type Props = {value: number};

export function fail(props: Props): number {
  if (props.value) throw new Error('from ' + helper());
  return 0;
}
module.hot.accept();
`;
  const {root,url,origin,symbolicate,save} = await serve(t,{
    'node_modules/lib/index.js':'export function helper() {\n  return "lib";\n}\nexport function crash() { null.x; }',
    'index.js':'require("./padding"); globalThis.app = require("./app"); globalThis.crash = require("lib").crash;',
    'padding.js':'globalThis.padding = 1;\n\n\n','app.ts':source});
  const code = await (await fetch(url)).text();
  const ctx = vm.createContext({WebSocket:class {},setTimeout() {}});
  ctx.globalEvalWithSourceUrl = (text,filename)=>vm.runInContext(text,ctx,{filename});
  vm.runInContext(code,ctx,{filename:url});
  const next = await connect(origin,code);
  const thrown = action => {
    try { action(); } catch ({stack}) {
      return [...stack.matchAll(/at (?:(\S+) )?\(?(http\S+):(\d+):(\d+)\)?/g)]
        .map(([,methodName='',file,line,column])=>({methodName,file,lineNumber:+line,column:column-1}));
    }
    assert.fail('Expected an error');
  };
  const position = ({file,lineNumber,column}) => [path.relative(root,file),lineNumber,column];

  const first = await symbolicate({stack:[...thrown(()=>ctx.app.fail({value:1})),
    {methodName:'call',file:'native',lineNumber:null,column:null},{methodName:'r',file:url,lineNumber:1,column:0}]});
  assert.deepEqual(position(first.stack[0]),['app.ts',5,25]);
  assert.match(first.stack[0].methodName,/fail$/);
  assert.equal(first.stack.at(-2).file,'native');
  assert.equal(first.stack.at(-1).collapse,true);
  assert.equal(first.codeFrame.fileName,path.join(root,'app.ts'));
  assert.deepEqual(first.codeFrame.location,{row:5,column:25});
  assert.match(first.codeFrame.content,/^> 5 \| {3}if \(props\.value\) throw/m);
  assert.deepEqual(position((await symbolicate({stack:thrown(ctx.crash)})).stack[0]).slice(0,2),['node_modules/lib/index.js',4]);

  await save({'app.ts':'// one\n// two\n'+source});
  const message = await next();
  assert.equal(message.type,'update');
  const old = ctx.app.fail;
  assert.equal(ctx.__rattleApply(message,origin+'/rattle-hot/'+message.revision+'/'),true);
  const second = await symbolicate({stack:thrown(()=>ctx.__r(message.modules[0][0]).fail({value:1}))});
  assert.deepEqual(position(second.stack[0]),['app.ts',7,25]);
  assert.match(second.codeFrame.content,/^>  7 \|/m);
  // The bundle was built from a source that is gone, but this place was asked for before.
  assert.deepEqual(position((await symbolicate({stack:thrown(()=>old({value:1}))})).stack[0]),['app.ts',5,25]);

  // This one was not. A wrong line would be worse than none.
  await fs.promises.writeFile(path.join(root,'padding.js'),'\n\nglobalThis.padding = 2;');
  const line = code.split('\n').findIndex(text=>text.includes('globalThis.padding'))+1;
  const {stack:[frame],codeFrame:none} = await symbolicate({stack:[{file:url,lineNumber:line,column:0}]});
  assert.deepEqual([path.relative(root,frame.file),frame.lineNumber],['padding.js',null]);
  assert.equal(none,null);
});

test('symbolicate rejects what is not a stack',async t=>{
  const {origin,symbolicate} = await serve(t,{'index.js':''});
  assert.equal(await symbolicate({}),400);
  assert.equal(await symbolicate({stack:[null]}),400);
  assert.equal(await symbolicate({stack:[],extraData:'x'.repeat(1024*1024)}),413);
  assert.deepEqual(await symbolicate({stack:[{}]}),{stack:[{}],codeFrame:null});
  const response = await fetch(origin+'/symbolicate',{method:'POST',body:'{"stack":[]}',headers:{Origin:'http://external.test'}});
  assert.equal(response.status,403);
});
