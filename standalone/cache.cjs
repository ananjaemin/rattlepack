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
  let stat;
  try { stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false}); }
  catch (error) { if (error.code==='ENOTDIR') return undefined; throw error; }
  return stat && [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
}

// Replay only after checking both positive and negative resolver inputs.
// On any difference repeat resolution, comparing full source digests before
// deciding which transforms to reuse.
function openCache(root,options,dir,previous,reset) {
  const started = BigInt(Date.now()) * 1000000n;
  const lock = ['../transform-lock.json','../package-lock.json','../package.json']
    .find(file=>fs.existsSync(path.join(__dirname,file)));
  const version = [...['.','../transform'].flatMap(dir=>fs.readdirSync(path.join(__dirname,dir))
    .filter(name=>name.endsWith('.cjs')).sort().map(name=>path.join(dir,name))),
    '../graph/extract.cjs','../graph/index.cjs','../bundle/link.cjs',lock,
    ...fs.readdirSync(path.join(__dirname,'../src')).filter(f=>f.endsWith('.rt')).sort().map(f=>'../src/'+f)].map(f=>digest(fs.readFileSync(path.join(__dirname,f))));
  // Only a digest is persisted. Never serialize raw environment values.
  const env = options.babel && digest(JSON.stringify(Object.keys(process.env).sort()
    .map(name=>[name,process.env[name]])));
  const key = digest(JSON.stringify([root,options,version,process.versions.v8]));
  const folder = dir || path.join(os.homedir(),'Library','Caches','rattlepack','transforms');
  const file = path.join(folder,key+'.bin');
  let state = previous?.key === key ? previous : null;
  if (!state && dir !== false && !reset) {
    try {
      const data = fs.readFileSync(file);
      if (data.length > 64 && digest(data.subarray(64)) === data.toString('ascii',0,64)) {
        const saved = deserialize(data.subarray(64));
        if (saved.key === key && saved.entries instanceof Map) state = saved;
      }
    } catch { /* missing or obsolete cache */ }
  }
  const generated = file=>options.worklets && /\/react-native-worklets\/\.worklets(?:\/|$)/.test(file);
  if (options.babel && state) {
    if (!state.inputs || !state.stable || state.env!==env) state = null;
    else for (const file of state.inputs) {
      const current = stamp(file);
      if (current===state.stamps.get(file)) continue;
      // Another platform can rewrite a shared worklet with identical content.
      if (current && generated(file) && state.entries.has(file) &&
          digest(fs.readFileSync(file))===state.entries.get(file).id) continue;
      state = null;
      break;
    }
  }
  const inputs = options.babel ? new Set(state?.inputs) : null;
  if (inputs) require('./babel-inputs.cjs').configFiles(root,inputs);
  const old = state?.entries;
  const entries = new Map();

  return {
    key,entries,inputs,
    replay() {
      if (!state?.snapshot || process.env.RATTLEPACK_VERIFY_CONTENT === '1') return null;
      for (const [file,expected] of state.stamps) {
        if (!inputs?.has(file) && stamp(file)!==expected) return null;
      }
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
      let stable = true;
      if (inputs) {
        require('./babel-inputs.cjs').nestedConfigs(root,entries,inputs);
        for (const file of entries.keys()) if (generated(file)) inputs.add(file);
        for (const file of inputs) observed.add(file);
      }
      // An edit during graph discovery can make the collected output older
      // than the final file metadata. Recheck digests on the next build.
      for (const file of observed) {
        const value = stamp(file);
        if (value && BigInt(value.slice(value.lastIndexOf(':')+1)) >= started && !generated(file)) {
          snapshot = null;
          if (inputs?.has(file)) stable = false;
        }
        if (generated(file) && entries.has(file) &&
            (!value || digest(fs.readFileSync(file))!==entries.get(file).id)) {
          stable = false;
          snapshot = null;
        }
        stamps.set(file,value);
      }
      const state = {key,entries,stamps,snapshot,inputs,stable,env};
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
