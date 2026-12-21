'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {createRequire} = require('node:module');
const {createBundler,link} = require('../bundle/index.cjs');
const {compile} = require('../transform/engine.cjs');
const {listen,clientSource} = require('./transport.cjs');
const {indexAssets} = require('./assets.cjs');
const {runtimeSource} = require('./runtime.cjs');

function snapshot({sections,graph,opts,main,refs}) {
  const files = new Map(), parents = new Map();
  let settings, hmr;
  const slots = new Map(sections.modules.map(([id],i) => [id,i]));
  for (const mod of graph.dependencies.values()) {
    const id = opts.createModuleId(mod.path);
    if (mod.path.endsWith('/react-native/Libraries/Utilities/DevSettings.js')) settings = id;
    if (mod.path.endsWith('/react-native/Libraries/Utilities/HMRClient.js')) hmr = id;
    if (mod.output.some(output => output.data.rattle) && slots.has(id)) {
      files.set(mod.path, {id, slot:slots.get(id), keys:[...mod.dependencies.keys()], body:mod.output.find(o=>o.data.rattle).data.code});
    }
    for (const dep of refs.get(id)) {
      if (!parents.has(dep)) parents.set(dep,[]);
      parents.get(dep).push(id);
    }
  }
  // Native RN calls HMRClient.setup after bootstrap. Our WebSocket owns
  // updates, so avoid opening a competing Metro /hot connection.
  const hooks = settings == null ? '' :
    'globalThis.__rattleReload=function(){__r('+settings+').default.reload()};\n';
  const disableMetro = hmr == null ? '' :
    '(function(c){c.setup=c.enable=c.disable=c.registerBundle=function(){};})(__r('+hmr+').default);\n';
  return {sections, refs, files, parents, entryId:opts.createModuleId(main),
    hooks:hooks + disableMetro, revision:randomUUID(), dirty:false};
}

function inverseFor(ids, parents) {
  const inverse = Object.create(null);
  const queue = new Set(ids);
  for (const id of queue) {
    inverse[id] = parents.get(id) ?? [];
    for (const parent of inverse[id]) queue.add(parent);
  }
  return inverse;
}

async function patch(state, paths) {
  if (paths.length > 64 || paths.some(file => !state.files.has(file))) return null;
  const updates = await Promise.all(paths.map(async file => {
    const meta = state.files.get(file);
    let source;
    try { source = await fs.promises.readFile(file,'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    if (source === meta.source) return false;
    const result = await compile(source,file,{dev:true,sourcemap:false});
    if (!result || result.dependencies.length !== meta.keys.length ||
        result.dependencies.some((d,i) => d.data.key !== meta.keys[i])) return null;
    if (result.code === meta.body) return false;
    const deps = state.refs.get(meta.id);
    const code = result.code.slice(0,-2) + ',' + meta.id + ',' + JSON.stringify(deps) + ');';
    return {meta,code,source,body:result.code};
  }));
  if (updates.some(item => item === null)) return null;
  const modules = [];
  for (const {meta,code,source,body} of updates.filter(Boolean)) {
    meta.source = source;
    meta.body = body;
    const pair = [meta.id,code];
    state.sections.modules[meta.slot] = pair;
    modules.push(pair);
  }
  if (!modules.length) return {type:'unchanged'};
  state.dirty = true;
  const baseRevision = state.revision;
  state.revision = randomUUID();
  return {type:'update', baseRevision, modules, inverseDependencies:inverseFor(modules.map(m=>m[0]),state.parents)};
}

async function start({root,port=8081,entry='index.js',workers=4,watch=true}) {
  root = fs.realpathSync(root);
  const build = createBundler(root);
  const states = new Map();
  let work = Promise.resolve(), timer, closing = false;
  const pending = new Set(), watchers = [];
  // macOS can delay recursive directory events. Watch a bounded set of
  // app files directly too, retaining recursive coverage for moves and adds.
  const fast = new Map();
  function track(file) {
    if (!watch || closing || fast.has(file)) return;
    if (fast.size >= 256) {
      const oldest = fast.keys().next().value;
      fast.get(oldest).close();
      fast.delete(oldest);
    }
    let watcher, disposed = false;
    const notify = () => {
      if (disposed) return;
      if (!watcher) attach();
      observe(path.dirname(file),path.basename(file));
    };
    const handle = {close() {
      disposed = true;
      watcher?.close();
      fs.unwatchFile(file,notify);
    }};
    const attach = () => {
      watcher?.close();
      watcher = null;
      try {
        const current = fs.watch(file,event => {
          if (disposed || watcher !== current) return;
          if (event === 'rename') {
            current.close();
            watcher = null;
          }
          notify();
        });
        watcher = current;
        current.on('error',()=>{
          current.close();
          if (watcher === current) watcher = null;
        });
      } catch { /* Polling remains active while an editor swaps files. */ }
    };
    attach();
    fs.watchFile(file,{interval:1000},notify);
    fast.set(file,handle);
  }
  function enqueue(action) {
    const task = work.then(action);
    work = task.catch(()=>{});
    return task;
  }
  async function fresh(platform) {
    let state;
    const result = await build({entry,platform,workers,engine:'rattle',dev:true,minify:false,assets:true,
      capture:info => { state = snapshot(info); }});
    state.code = result.code;
    state.assets = indexAssets(result.assets);
    states.set(platform,state);
    // A structural change can orphan watched files. Keep watches that are
    // still used by either platform, freeing slots for newly imported files.
    for (const [file,handle] of fast) {
      if (states.get('ios')?.files.has(file) || states.get('android')?.files.has(file)) continue;
      handle.close();
      fast.delete(file);
    }
    for (const file of state.files.keys()) {
      if (fast.size >= 256) break;
      track(file);
    }
    return state;
  }
  const getAsset = route => states.get(route.platform)?.assets.get(route.asset);
  const transport = await listen({port, getAsset, getBundle:route => enqueue(async () => {
    if (route.entry !== entry) throw Error('Unexpected entry');
    const state = states.get(route.platform) ?? await fresh(route.platform);
    if (state.dirty) {
      state.code = link(state.entryId,state.sections,state.refs);
      state.dirty = false;
    }
    const revision = state.revision;
    return {revision,code:state.code + '\n' + runtimeSource() + state.hooks +
      clientSource({...route,revision,port:transport.port})};
  })});

  function change(paths) {
    return enqueue(async () => {
      for (const [platform,state] of states) {
        const changed = new Set([...(state.failed ?? []), ...paths]);
        try {
          const update = await patch(state,[...changed]);
          if (update?.type === 'unchanged') { state.failed = null; continue; }
          if (!update) await fresh(platform);
          else for (const file of changed) track(file);
          state.failed = null;
          transport.broadcast({entry,platform,revision:states.get(platform).revision,
            ...(update ?? {type:'reload'})});
        } catch (error) {
          state.failed = changed;
          transport.broadcast({entry,platform,type:'error',message:error.message});
        }
      }
    });
  }
  function observe(dir,file) {
    if (closing || file && /(^|\/)(\.git|\.darwin|node_modules)(\/|$)/.test(file)) return;
    if (file && /(^|\/)(\.watchman-cookie-|\.metro-health-check|\.DS_Store)/.test(file)) return;
    pending.add(file ? path.join(dir,file) : dir);
    if (!timer) timer = setTimeout(() => {
      timer = null;
      const batch = [...pending];
      pending.clear();
      change(batch).catch(console.error);
    },2);
  }
  async function close() {
    closing = true;
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    for (const watcher of fast.values()) watcher.close();
    fast.clear();
    await transport.close();
    await work;
  }
  try {
    if (watch) {
      const app = createRequire(path.join(root,'package.json'));
      const config = await app('metro').loadConfig({cwd:root});
      const roots = [root,config.projectRoot,...config.watchFolders].map(x=>fs.realpathSync(x))
        .sort((a,b)=>a.length-b.length);
      for (const [i,dir] of roots.entries()) {
        if (roots.slice(0,i).some(p=>dir===p || dir.startsWith(p+path.sep))) continue;
        const watcher = fs.watch(dir,{recursive:true},(_,file)=>observe(dir,file));
        watchers.push(watcher);
        watcher.on('error', error => { console.error(error); close().catch(console.error); });
      }
    }
    return {port:transport.port,change,close};
  } catch (error) { await close(); throw error; }
}
module.exports = {start,patch,inverseFor};
