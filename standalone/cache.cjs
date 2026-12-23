'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createHash,randomUUID} = require('node:crypto');
const {serialize,deserialize} = require('node:v8');
const {crc32} = require('node:zlib');
const {kinds,stamp,merge,empty,Table,check} = require('./inputs.cjs');
const {densities} = require('./assets.cjs');

function digest(...parts) {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return hash.digest('hex');
}

const folderOf = dir=>dir || path.join(os.homedir(),'Library','Caches','rattlepack','transforms');
const project = (root,build)=>digest(root).slice(0,16)+(build ? '-'+build.platform+(build.dev ? '-dev' : '')+'-' : '');

// Whether an earlier build of this project left a cache. What it is worth is only
// known once all the options are.
function cached(root,build,dir=process.env.RATTLEPACK_CACHE_DIR) {
  try { return fs.readdirSync(folderOf(dir)).some(name=>name.startsWith(project(root,build))); }
  catch { return false; }
}

// Replay only after checking both positive and negative resolver inputs. If the
// resolver would still answer as before, resolve and transform only the modules
// that changed. Otherwise repeat resolution, comparing full source digests before
// deciding which transforms to reuse.
async function openCache(root,options,dir,previous,reset) {
  const started = BigInt(Date.now()) * 1000000n;
  const lock = ['../transform-lock.json','../package-lock.json','../package.json']
    .find(file=>fs.existsSync(path.join(__dirname,file)));
  const version = [...['.','../transform'].flatMap(dir=>fs.readdirSync(path.join(__dirname,dir))
    .filter(name=>name.endsWith('.cjs')).sort().map(name=>path.join(dir,name))),
    '../graph/extract.cjs','../graph/index.cjs','../bundle/link.cjs','../bundle/sources.cjs',lock,
    ...fs.readdirSync(path.join(__dirname,'../src')).filter(f=>f.endsWith('.rt')).sort().map(f=>'../src/'+f)].map(f=>digest(fs.readFileSync(path.join(__dirname,f))));
  // Only a digest is persisted. Never serialize raw environment values.
  const env = options.babel && digest(JSON.stringify(Object.keys(process.env).sort()
    .map(name=>[name,process.env[name]])));
  const key = digest(JSON.stringify([root,options,version,process.versions.v8]));
  const file = path.join(folderOf(dir),project(root,options)+key+'.bin');
  const verify = process.env.RATTLEPACK_VERIFY_CONTENT === '1';
  const generated = file=>options.worklets && /\/react-native-worklets\/\.worklets\//.test(file);
  let state = null, changes = [];
  try {
    if (previous?.key === key) {
      changes = check(previous.table);
      state = previous;
    } else if (dir !== false && !reset) ({state,changes} = await load(file,key));
  } catch { /* missing or obsolete cache */ }
  if (options.babel && !(state?.stable && state.env===env)) state = null;
  // Whether each answer of the resolver still holds, and the new stamps.
  let same = !!state?.snapshot && !verify;
  const fresh = new Map();
  for (const change of state ? changes : []) {
    const file = state.table.files[change.row], kind = state.table.kind(change.row);
    fresh.set(change.row,change);
    if (change.same) continue;
    // Another platform can rewrite a shared worklet with identical content.
    if (kind===kinds.generated && change.stamp[0] && state.entries.get(file)?.id===digest(fs.readFileSync(file))) continue;
    if (kind>=kinds.generated) { state = null; break; }
    same = false;
  }
  const changed = state && same ? edited() : null;
  const touched = new Set(fresh.keys());
  if (!changed) fresh.clear();
  const inputs = options.babel ? new Set(state?.inputs) : null;
  if (inputs) require('./babel-inputs.cjs').configFiles(root,inputs);
  const old = state?.entries;
  const entries = new Map();
  // Stamps from before a file was read, and what the resolver saw.
  const stamps = new Map(), seen = new Map(), contexts = new Set();
  // Whether a directory changed while the resolvers looked at it.
  let unsure = false;

  // The modules to build again, or null to resolve every request.
  function edited() {
    const {found} = state.snapshot, files = new Set(), modules = new Set(), folders = new Set();
    for (const row of fresh.keys()) {
      const file = state.table.files[row];
      if (state.table.kind(row)!==kinds.file) { folders.add(file); continue; }
      if (fs.realpathSync.native(file)!==file) { if (found.has(file)) return null; continue; }
      const id = state.entries.get(file)?.id;
      if (id && id===digest(fs.readFileSync(file))) continue;
      files.add(file);
      if (found.has(file)) modules.add(file);
    }
    if (!files.size && !folders.size) return modules;
    for (const {path,output} of found.values()) {
      // An image for another screen density can come or go.
      if (output.asset && folders.has(output.asset.fileSystemLocation) &&
          !sameFiles(output.asset,densities(path,options.platform))) return null;
      // A stylesheet depends on the class names in every other file.
      if (files.size && output.styles || output.asset?.files.some(file=>files.has(file))) modules.add(path);
    }
    return modules;
  }

  return {
    key,entries,inputs,
    // The last build, if nothing in it changed.
    replay:()=>changed && !changed.size ? state : null,
    // A module of the last build that did not change.
    known(file) {
      if (!changed || changed.has(file)) return;
      const mod = state.snapshot.found.get(file);
      if (mod && old.has(file)) entries.set(file,old.get(file));
      return mod;
    },
    // Where the requests of a changed module led before. An answer that is not a
    // file can depend on the module itself.
    answers(file) {
      const answers = new Map();
      for (const {request,mode,path} of changed && state.snapshot.found.get(file)?.dependencies || [])
        if (path[0]!=='\0') answers.set(mode+request,path);
      return answers;
    },
    read(file) {
      // The check just compared this file.
      const row = verify ? undefined : state?.table.row(file), known = old?.get(file);
      if (row!==undefined && known && !touched.has(row)) {
        stamps.set(file,state.table.stamp(row));
        entries.set(file,known);
        return {result:known.output};
      }
      stamps.set(file,stamp(file));
      const source = fs.readFileSync(file,'utf8');
      const id = digest(source);
      if (known?.id === id) {
        entries.set(file,known);
        return {result:known.output};
      }
      entries.set(file,{id});
      return {source};
    },
    save(file,output) {
      // Bytes load without a copy.
      if (output.section) output.section = Buffer.from(output.section);
      entries.get(file).output = output;
    },
    observe(type,file,names) {
      const before = seen.get(file);
      // Several resolvers can look for different names in one directory. The build
      // itself adds worklets while they look, under names that follow the content.
      if (type==='L' && before?.type==='L' && !generated(file+'/')) {
        names = merge(before.names,names);
        if (names===null) unsure = true;
      }
      if (!before || before.type==='N' || type==='L') seen.set(file,{type,names:names ?? before?.names});
    },
    context:dir=>contexts.add(dir),
    commit(snapshot,observed,assets) {
      const {found} = snapshot;
      const table = changed ? state.table : new Table(), added = [];
      let stable = true;
      if (unsure) snapshot = null;
      if (inputs) {
        require('./babel-inputs.cjs').nestedConfigs(root,entries,inputs);
        for (const file of entries.keys()) if (generated(file)) inputs.add(file);
      }
      const images = new Set(assets.flatMap(asset=>asset.files));
      const rows = new Map();
      const add = (file,kind)=>rows.set(file,Math.max(kind,rows.get(file) ?? 0));
      const manifest = file=>path.basename(file)==='package.json';
      for (const [file,{type}] of seen) {
        // Worklets names these files by their content.
        if (type==='D' || type==='L' && generated(file+'/')) add(file,kinds.directory);
        else if (type==='L') add(file,kinds.listing);
        else add(file,manifest(file) ? kinds.other : kinds.file);
      }
      for (const file of contexts) add(file,kinds.listing);
      for (const asset of assets) add(asset.fileSystemLocation,kinds.directory);
      for (const file of observed) add(file,!manifest(file) && (found.has(file) || images.has(file)) ? kinds.file : kinds.other);
      for (const file of inputs ?? []) add(file,generated(file) ? kinds.generated : kinds.config);
      for (const [file,kind] of rows) {
        const {type,names} = seen.get(file) ?? {};
        const row = table.row(file);
        if (kind===kinds.generated && !(row!==undefined && old.get(file)===entries.get(file)) && entries.has(file) &&
            (!fs.existsSync(file) || digest(fs.readFileSync(file))!==entries.get(file).id)) {
          stable = false;
          snapshot = null;
        }
        if (row!==undefined) {
          const before = table.kind(row);
          if (kind>before) fresh.set(row,{...fresh.get(row),kind,names});
          else if (type==='L' && before===kinds.listing) {
            // The resolver looked for more names, or again after the check.
            const known = table.names(row), all = merge(known,names);
            if (all===null) snapshot = null;
            else if (all!==known) fresh.set(row,{...fresh.get(row),names:all});
          }
          continue;
        }
        let value = stamps.get(file) ?? stamp(file);
        // An edit during graph discovery can make the collected output older
        // than the final file metadata. Recheck digests on the next build.
        if (value && value[3]>=started && kind!==kinds.generated) {
          // The resolver says which names it saw, so compare those next time.
          if (kind===kinds.directory || kind===kinds.listing && !contexts.has(file)) value = [...value.slice(0,3),0n];
          else snapshot = null;
          if (kind===kinds.config) stable = false;
        }
        // It was removed after the resolver saw it.
        if (!value && (type==='D' || type==='F' || type==='L' && !empty(names))) snapshot = null;
        added.push({file,kind,stamp:value,names});
      }
      const next = {key,entries,table:table.update(fresh,added),snapshot,inputs,stable,env};
      if (dir !== false) store(file,next);
      return next;
    },
  };
}

const sameFiles = ({files,scales},found)=>found.size===files.length &&
  files.every((file,i)=>found.get(scales[i])?.file===file);

function store(file,{table,snapshot,...state}) {
  const temp = file+'.'+randomUUID();
  try {
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    // Linking again is faster than loading the last bundle and its map.
    const body = serialize({...state,snapshot:snapshot && {found:snapshot.found}});
    if (body.length > 1024 * 1024 * 1024) return;
    const parts = [table.encode(),body], sum = Buffer.alloc(4);
    sum.writeUInt32LE(checksum(parts));
    const fd = fs.openSync(temp,'wx',0o600);
    try { for (const part of [...parts,sum]) fs.writeFileSync(fd,part); }
    finally { fs.closeSync(fd); }
    fs.renameSync(temp,file);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch {}
    if (process.env.RATTLEPACK_DEBUG) console.error('Cache write skipped',error.message);
  }
}

// Finds a damaged file. The name of the file already says what it belongs to.
const checksum = parts=>parts.reduce((sum,part)=>crc32(part,sum),0);

// The table of inputs, the state and a checksum of both.
async function load(file,key) {
  const fd = fs.openSync(file);
  try {
    const checked = check(fd);
    checked.catch(()=>{});
    const data = Buffer.allocUnsafe(fs.fstatSync(fd).size);
    // The native check reads from the shared offset, so leave that one alone.
    for (let at = 0; at < data.length;) {
      const count = fs.readSync(fd,data,at,data.length-at,at);
      if (!count) return {state:null};
      at += count;
    }
    const end = data.length-4;
    if (end < 16 || checksum([data.subarray(0,end)]) !== data.readUInt32LE(end)) return {state:null};
    const size = Number(data.readBigUInt64LE(0));
    const state = deserialize(data.subarray(size,end));
    if (state.key !== key) return {state:null};
    return {state:{...state,table:Table.decode(data.subarray(0,size))},changes:await checked};
  } finally { fs.closeSync(fd); }
}
module.exports = {openCache,cached};
