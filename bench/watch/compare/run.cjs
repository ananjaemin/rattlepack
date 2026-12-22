'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { once, EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const assert = require('node:assert/strict');
const edits = require('./edits.cjs');
const [engine, dir, cli] = process.argv.slice(2);
const root = fs.realpathSync(dir);
const file = path.join(root,'index.js');
const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-watch-'));
const out = path.join(temp,'main.js');
const app = require('node:module').createRequire(path.join(root,'package.json'));
const samples = [];
function verify(edit,start) {
  const ms = performance.now() - start;
  const buf = fs.readFileSync(out);
  assert.ok(buf.includes(edit.marker),edit.marker);
  assert.equal(buf.includes('__LARGE__'),edit.added);
  if (edit.kind !== 'initial') samples.push({kind:edit.kind,ms:+ms.toFixed(2),bytes:buf.length,
    hash:require('node:crypto').createHash('sha256').update(buf).digest('hex')});
}
async function rattle() {
  const child = spawn(process.execPath,[cli || require.resolve('../../../bundle/cli.cjs'),'index.js','--watch',
    '--platform','ios','--workers','3','--root',root,'--out',out],{stdio:['ignore','pipe','inherit'],
    env:{...process.env,RATTLEPACK_CACHE_DIR:path.join(temp,'cache')}});
  const exited = once(child,'exit');
  const timeout = setTimeout(()=>child.kill(),90000);
  try {
    let i=0,start=0;
    for await (const line of createInterface({input:child.stdout})) {
      verify(edits[i],start);
      if (i) samples.at(-1).transformed = JSON.parse(line).transformed;
      if (++i===edits.length) return;
      await delay(200);
      start=performance.now();
      fs.writeFileSync(file,edits[i].source);
    }
    throw Error('Early watch exit');
  } finally { clearTimeout(timeout); child.kill(); await exited; }
}
async function metro() {
  process.chdir(root);
  const config = await app('metro').loadConfig({cwd:root,maxWorkers:3});
  config.cacheStores=[new (app('metro-cache').FileStore)({root:temp})];
  config.fileMapCacheDirectory=temp;
  config.reporter={update(){}};
  const Server=app('metro/private/Server').default;
  const server=new Server(config,{watch:true});
  const emit = ()=>new Promise((resolve,reject)=>{
    const req=Object.assign(new EventEmitter(),{method:'GET',headers:{host:'localhost:8081'},socket:{},
      url:'/index.bundle?platform=ios&dev=false&minify=true&excludeSource=true'});
    const res=Object.assign(new EventEmitter(),{setHeader(){},writeHead(n){this.statusCode=n;},end(code){
      if (this.statusCode>=400) return reject(Error(String(code).slice(0,1000)));
      fs.writeFileSync(out+'.tmp',code);
      fs.renameSync(out+'.tmp',out);
      resolve();
      this.emit('finish');
    }});
    server.processRequest(req,res,reject);
  });
  try {
    await emit();
    verify(edits[0],0);
    const graph=await server.getBundler().getBundler().getDependencyGraph();
    const watcher=graph.getWatcher();
    for (const edit of edits.slice(1)) {
      await delay(200);
      const changed=new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('No Metro change event')),30000);
        function check({changes,rootDir}) {
          if (![...changes.modifiedFiles,...changes.addedFiles].some(([name])=>path.resolve(rootDir,name)===file)) return;
          clearTimeout(timer);
          watcher.off('change',check);
          resolve();
        }
        watcher.on('change',check);
      });
      const start=performance.now();
      fs.writeFileSync(file,edit.source);
      await changed;
      await emit();
      verify(edit,start);
    }
  } finally { await server.end(); }
}
(async()=>{
  try {
    assert.equal(fs.readFileSync(file,'utf8'),edits[0].source);
    try { await (engine==='metro'?metro():rattle()); }
    finally { fs.writeFileSync(file,edits[0].source); }
    console.log(JSON.stringify(samples));
  } finally { fs.rmSync(temp,{recursive:true,force:true}); }
})().then(()=>process.exit(0),error=>{console.error(error);process.exit(1);});
