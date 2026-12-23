'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {createHash,randomUUID} = require('node:crypto');
const {packageDir} = require('./packages.cjs');

const digest = (...parts)=>{
  const hash = createHash('sha256');
  // The length keeps two parts from running into each other.
  for (const part of parts) hash.update(Buffer.byteLength(part)+':').update(part);
  return hash.digest();
};
const SIZE = 32;

// The last bytecode of a project, after a digest of what it was made from and one
// of itself. Another build replaces it, so the cache does not grow.
function load(file,key) {
  let data;
  try { data = fs.readFileSync(file); } catch { return null; }
  const body = data.subarray(2*SIZE);
  if (data.length < 2*SIZE+8 || !data.subarray(0,SIZE).equals(key) || !data.subarray(SIZE,2*SIZE).equals(digest(body))) return null;
  const end = 8+Number(body.readBigUInt64LE(0));
  return {data:body.subarray(8,end),map:body.length > end ? body.toString('utf8',end) : undefined};
}
function store(file,key,{data,map=''}) {
  const temp = file+'.'+randomUUID();
  try {
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    const size = Buffer.alloc(8);
    size.writeBigUInt64LE(BigInt(data.length));
    const body = Buffer.concat([size,data,Buffer.from(map)]);
    fs.writeFileSync(temp,Buffer.concat([key,digest(body),body]),{mode:0o600});
    fs.renameSync(temp,file);
  } catch (error) {
    fs.rmSync(temp,{force:true});
    if (process.env.RATTLEPACK_DEBUG) console.error('Cache write skipped',error.message);
  }
}

// Always use the application's compiler. A different Hermes version can
// produce bytecode that its native runtime refuses to load.
function bytecode(root,code,{compact=false,map=false,platform='',reset=false,cacheDir=process.env.RATTLEPACK_CACHE_DIR}={}) {
  const compiler = path.join(packageDir(root,'hermes-compiler'),'hermesc','osx-bin','hermesc');
  const args = ['-w','-O','-emit-binary',...(compact ? ['-g0'] : []),...(map ? ['-output-source-map'] : [])];
  const file = path.join(cacheDir || path.join(os.homedir(),'Library','Caches','rattlepack','transforms'),
    digest('hermes',root,platform,...args).toString('hex')+'.hbc');
  const key = digest(code,fs.readFileSync(compiler),...args);
  const known = !reset && load(file,key);
  if (known) return {...known,cached:true};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'rp-hermes-'));
  try {
    const input = path.join(dir,'app.js');
    const output = path.join(dir,'app.hbc');
    fs.writeFileSync(input,code);
    execFileSync(compiler,[...args,'-out',output,input],{stdio:['ignore','ignore','pipe']});
    const data = fs.readFileSync(output);
    if (data.length<8 || data.readBigUInt64LE()!==0x1f1903c103bc1fc6n)
      throw Error('Invalid Hermes bytecode header');
    const result = {data,map:map ? fs.readFileSync(output+'.map','utf8') : undefined};
    store(file,key,result);
    return {...result,cached:false};
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
module.exports = {bytecode};
