'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash,randomUUID} = require('node:crypto');
const {serialize,deserialize} = require('node:v8');

function digest(data) {
  return createHash('sha256').update(data).digest('hex');
}

function stamp(file) {
  const stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false});
  return stat && [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}

// Replay only after checking both positive and negative resolver inputs.
// On any difference repeat resolution, comparing full source digests before
// deciding which transforms to reuse.
function openCache(root,options,dir,previous) {
  const started = BigInt(Date.now()) * 1000000n;
  const version = [...fs.readdirSync(__dirname).filter(name=>name.endsWith('.cjs')).sort(),'../transform/engine.cjs',
    '../graph/extract.cjs','../graph/index.cjs','../bundle/link.cjs','../package-lock.json',
    ...fs.readdirSync(path.join(__dirname,'../src')).filter(f=>f.endsWith('.rt')).sort().map(f=>'../src/'+f)].map(f=>digest(fs.readFileSync(path.join(__dirname,f))));
  const key = digest(JSON.stringify([root,options,version,process.versions.v8]));
  const folder = dir || path.join(os.homedir(),'Library','Caches','rattlepack','transforms');
  const file = path.join(folder,key+'.bin');
  let state = previous?.key === key ? previous : null;
  if (!state && dir !== false) {
    try {
      const data = fs.readFileSync(file);
      if (data.length > 64 && digest(data.subarray(64)) === data.toString('ascii',0,64)) {
        const saved = deserialize(data.subarray(64));
        if (saved.key === key && saved.entries instanceof Map) state = saved;
      }
    } catch { /* missing or obsolete cache */ }
  }
  const old = state?.entries;
  const entries = new Map();

  return {
    key,entries,
    replay() {
      if (!state?.snapshot || process.env.RATTLEPACK_VERIFY_CONTENT === '1') return null;
      for (const [file,expected] of state.stamps) if (stamp(file)!==expected) return null;
      return state;
    },
    read(file) {
      const source = fs.readFileSync(file,'utf8');
      const id = digest(source);
      const cached = old?.get(file);
      if (cached?.id === id) {
        entries.set(file,cached);
        return {result:cached.output};
      }
      entries.set(file,{id});

      return {source};
    },
    save(file,output) { entries.get(file).output = output; },
    commit(snapshot,observed) {
      const stamps = new Map();
      // An edit during graph discovery can make the collected output older
      // than the final file metadata. Recheck digests on the next build.
      for (const file of observed) {
        const value = stamp(file);
        if (value && BigInt(value.slice(value.lastIndexOf(':')+1)) >= started) snapshot = null;
        stamps.set(file,value);
      }
      const state = {key,entries,stamps,snapshot};
      if (dir === false) return state;
      const temp = file+'.'+randomUUID();
      try {
        fs.mkdirSync(folder,{recursive:true,mode:0o700});
        const body = serialize(state);
        if (body.length <= 128 * 1024 * 1024) {
          fs.writeFileSync(temp,Buffer.concat([Buffer.from(digest(body)),body]),{flag:'wx',mode:0o600});
          fs.renameSync(temp,file);
        }
      } catch (error) {
        try { fs.unlinkSync(temp); } catch {}
        if (process.env.RATTLEPACK_DEBUG) console.error('Cache write skipped',error.message);
      }
      return state;
    },
  };
}
module.exports = {openCache};
