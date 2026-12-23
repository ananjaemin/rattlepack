'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout:delay} = require('node:timers/promises');
const {bundle,createBundler,link} = require('../bundle/index.cjs');
const {compile} = require('../transform/engine.cjs');
const {workletFile} = require('../standalone/index.cjs');
const {usesExpo,defaultEntry} = require('../standalone/expo.cjs');
const {transformWorker} = require('./worker.cjs');
const {listen,clientSource} = require('./transport.cjs');
const {indexAssets} = require('./assets.cjs');
const {createSymbolicator} = require('./symbolicate.cjs');
const {logBox,response} = require('./errors.cjs');
const {createDevTools} = require('./devtools.cjs');
const {runtimeSource,hooksSource} = require('./runtime.cjs');
const {unwatched,warn} = require('../bundle/warnings.cjs');

const reactNative = /\/react-native\/Libraries\/(?:Utilities|Core|LogBox|NativeModules\/specs)\/(DevSettings|HMRClient|LogBox|NativeRedBox|NativeExceptionsManager)\.js$/;

function snapshot({sections,graph,opts,main,refs}) {
  const files = new Map(), sheets = new Set(), parents = new Map(), paths = new Map(), own = {};
  const slots = new Map(sections.modules.map(([id],i) => [id,i]));
  // In bundle mode every runtime of Worklets has its own copy of a module. An
  // update only reaches the main one, so what a worklet imports needs a reload.
  const shared = new Set();
  for (const file of graph.dependencies.keys()) if (workletFile.test(file)) shared.add(opts.createModuleId(file));
  for (const id of shared) for (const dep of refs.get(id)) shared.add(dep);
  for (const mod of graph.dependencies.values()) {
    const id = opts.createModuleId(mod.path);
    paths.set(id,mod.path);
    if (mod.output.some(output => output.data.styles)) sheets.add(mod.path);
    const name = reactNative.exec(mod.path);
    if (name) own[name[1]] = id;
    if (mod.output.some(output => output.data.rattle) && slots.has(id) && !shared.has(id)) {
      files.set(mod.path, {id, slot:slots.get(id), keys:[...mod.dependencies.keys()], body:mod.output.find(o=>o.data.rattle).data.code});
    }
    for (const dep of refs.get(id)) {
      if (!parents.has(dep)) parents.set(dep,[]);
      parents.get(dep).push(id);
    }
  }
  return {sections, refs, files, sheets, parents, paths, main, inputs:new Set(graph.dependencies.keys()), entryId:opts.createModuleId(main),
    shared, dropped:new Map(), hooks:hooksSource(own), revision:randomUUID(), dirty:false};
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
  if (paths.length > 64 || paths.some(file => !state.files.has(file) || state.babel?.inputs.has(file))) return null;
  const updates = await Promise.all(paths.map(async file => {
    const meta = state.files.get(file);
    let source;
    try { source = await fs.promises.readFile(file,'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    const sheet = state.sheets.has(file);
    // A stylesheet also depends on the class names in every other file.
    if (source === meta.source && !sheet) return false;
    const result = await (sheet ? state.styles.compile(file).then(({output})=>output) :
      state.babel ? state.babel.transform(file,source) : compile(source,file,{dev:true,sourcemap:false,platform:state.platform}));
    if (!result || result.dependencies.length !== meta.keys.length ||
        result.dependencies.some((d,i) => (d.data ?? d).key !== meta.keys[i])) return null;
    if (result.code === meta.body) return false;
    // The ID, the imports and the name after the body stay the same.
    const code = result.code.slice(0,-2) + state.sections.modules[meta.slot][1].slice(meta.body.length-2);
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
  return update(state,baseRevision,modules);
}

function update(state, baseRevision, modules) {
  return {type:'update', baseRevision, modules, inverseDependencies:inverseFor(modules.map(m=>m[0]),state.parents)};
}

// Files outside the graph can still change what an import resolves to, so they
// need a rebuild. Most change nothing: an editor's temporary file, a README.
function relevant(state, file) {
  if (state.inputs.has(file) || state.babel?.inputs.has(file)) return true;
  for (const asset of state.assets.values()) if (asset.file === file) return true;
  // Xcode and Gradle write thousands of files next to the app.
  if (/\/(ios\/(build|Pods)|android\/(.*\/)?(build|\.gradle|\.cxx))(\/|$)/.test(file)) return false;
  if (fs.existsSync(file)) return true;
  for (const input of state.inputs) if (input.startsWith(file+path.sep)) return true;
  return false;
}

// Worklets runs the bundle on its own runtimes too, where nothing of React
// Native is loaded. Only the main runtime, number 1, takes updates.
// The address names the revision, so that an error or a breakpoint in an app that
// was not reloaded still refers to the code it runs.
function ending({host,platform,entry,revision},hooks) {
  const address = type => 'http://'+host+'/'+entry.replace(/\.js$/,'')+'.'+type+'?platform='+platform+'&revision='+revision;
  return '\nif((globalThis.__RUNTIME_KIND??1)===1){\n'+runtimeSource()+hooks+clientSource({host,platform,entry,revision})+
    '}\n//# sourceMappingURL='+address('map')+'\n//# sourceURL='+address('bundle')+'\n';
}

// What a client on the previous build needs to reach the next one. Null means
// a reload: something other than app code changed, or a worklet needs a new module.
function compare(previous, next) {
  const fixed = ({sections:{pre,post},entryId}) => JSON.stringify([entryId,pre,post]);
  if (fixed(previous) !== fixed(next)) return null;
  const app = new Set([...next.files.values()].map(meta=>meta.id));
  // A module that nothing imports any more stays in the app, so it can only come
  // back as it was.
  const dropped = new Map([...previous.dropped,...previous.sections.modules]);
  const known = new Map(previous.sections.modules), added = [], modules = [];
  for (const mod of next.sections.modules) {
    const [id,code] = mod;
    const old = dropped.get(id);
    dropped.delete(id);
    if (old === code && known.has(id)) continue;
    if (old != null && old !== code) {
      if (!known.has(id) || !app.has(id)) return null;
      modules.push(mod);
    } else if (next.shared.has(id)) return null;
    else added.push(mod);
  }
  next.dropped = dropped;
  if (!modules.length && !added.length) {
    next.revision = previous.revision;
    return {type:'unchanged'};
  }
  return {...update(next,previous.revision,modules),added};
}

function stamp(files) {
  return [...files].map(file => {
    const stat = fs.statSync(file,{bigint:true,throwIfNoEntry:false});
    return stat ? stat.mtimeNs + ':' + stat.size : '';
  }).join();
}

// A watch event can arrive while the file is still being written, and the read
// then returns a cut-off file. Only report a failure once the files hold still.
async function settled(files, action) {
  for (let tries = 5;; tries--) {
    const before = stamp(files);
    try { return await action(); }
    catch (error) {
      await delay(20);
      if (!tries || stamp(files) === before) throw error;
    }
  }
}

async function start({root,port=8081,lan=false,entry,workers=4,watch=true,watchFolders=[],resetCache=false,
                      babel=false,worklets=false,polyfills=[],alias,sourceExts,inlineRem,expo}) {
  root = fs.realpathSync(root);
  expo ??= usesExpo(root);
  // The entry of an Expo app can be in a package and differ per platform. The
  // address of the bundle stays the same.
  const source = entry || !expo ? ()=>entry : platform=>defaultEntry(root,platform);
  entry ??= 'index.js';
  const build = createBundler(root);
  const states = new Map(), compilers = new Map(), numbers = {ios:new Map(),android:new Map()};
  const outside = unwatched([root,...watchFolders].map(dir=>fs.realpathSync(dir)));
  let work = Promise.resolve(), timer, closing = false;
  const symbols = createSymbolicator(root);
  function compiler(platform,worker) {
    if (!compilers.has(platform)) compilers.set(platform,transformWorker(states.get(platform).options,worker));
    return compilers.get(platform);
  }
  const mapped = platform => (file,source) => compiler(platform).transform(file,source,true);
  const pending = new Set(), watchers = [];
  let queued = false;
  // macOS can delay recursive directory events. Watch a bounded set of
  // app files directly too, retaining recursive coverage for moves and adds.
  const fast = new Map();
  // Exhausted watch quotas should not terminate an otherwise healthy server.
  // Poll known inputs and their parent directories to cover replacement,
  // deletion and additions such as a new platform-specific sibling.
  let polling = false;
  const polls = new Map();
  function refreshPolls() {
    if (!polling || closing) return;
    const wanted = new Set([root,...watchFolders]);
    function add(file) {
      if (!path.isAbsolute(file) || /(^|\/)(node_modules|\.git|\.darwin)\//.test(path.relative(root,file))) return;
      wanted.add(file);
      wanted.add(path.dirname(file));
    }
    for (const state of states.values()) {
      for (const file of [...state.inputs,...(state.babel?.inputs ?? [])]) add(file);
      for (const {file} of state.assets.values()) add(file);
    }
    for (const [file,notify] of polls) {
      if (wanted.has(file)) continue;
      fs.unwatchFile(file,notify);
      polls.delete(file);
    }
    for (const file of wanted) {
      if (polls.has(file)) continue;
      const notify = ()=>observe(path.dirname(file),path.basename(file));
      fs.watchFile(file,{interval:1000},notify);
      polls.set(file,notify);
    }
  }
  function fallback(error) {
    if (closing || polling) return true;
    if (!['EMFILE','ENFILE','ENOSPC'].includes(error.code)) return false;
    polling = true;
    for (const watcher of watchers.splice(0)) watcher.close();
    for (const watcher of fast.values()) watcher.close();
    fast.clear();
    console.warn('[Rattlepack] '+error.code+' while watching files, polling dependencies every second');
    refreshPolls();
    return true;
  }
  function track(file) {
    if (!watch || polling || closing || fast.has(file)) return;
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
  // Loads the plugins and lets V8 optimize them, or the first edit waits for
  // that. An edit in between waits for one file at most.
  function warmUp({babel,files}) {
    const own = [...files.keys()].filter(file=>/\.[jt]sx?$/.test(file) && !file.includes('/node_modules/'));
    let left = 8;
    const next = ()=>{
      const file = own.pop();
      if (!file || !left || closing) return;
      enqueue(async ()=>{
        const source = await fs.promises.readFile(file,'utf8');
        if (!/<[A-Za-z>]/.test(source)) return;
        left--;
        await babel.transform(file,source);
      }).catch(()=>{}).then(next);
    };
    next();
  }
  async function fresh(platform) {
    let state, worker;
    const cold = !compilers.has(platform);
    const result = await build({entry:source(platform),platform,workers,engine:'rattle',dev:true,minify:false,assets:true,
      babel,worklets,polyfills,alias,sourceExts,inlineRem,expo,ids:numbers[platform],resetCache:resetCache && !states.has(platform),
      keep:cold && (used => { worker = used; }),
      capture:info => { state = snapshot(info); }}).catch(async error => { await worker?.terminate(); throw error; });
    state.platform = platform;
    state.code = result.code;
    state.assets = indexAssets(result.assets);
    state.options = result.options;
    state.styles = result.styles;
    states.set(platform,state);
    if (result.inputs) {
      state.babel = compiler(platform,worker);
      if (cold && !worker) warmUp(state);
      for (const file of result.inputs) state.babel.inputs.add(file);
    }
    if (watch) warn(outside(state.inputs));
    refreshPolls();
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
  const getMap = ({update,revision}) => {
    if (update) return symbols.updateMap(update);
    const build = async platform => {
      let captured;
      const {map} = await bundle({root,entry:source(platform),platform,workers,engine:'rattle',dev:true,minify:false,
        babel,worklets,polyfills,alias,sourceExts,inlineRem,expo,ids:numbers[platform],sourceMap:'index.map',capture:info => { captured = info; }});
      const {sections,graph,opts} = captured;
      return {sections,map,paths:new Map([...graph.dependencies.keys()].map(file=>[opts.createModuleId(file),file]))};
    };
    const make = () => symbols.bundleMap(revision,build);
    // The Worklets plugin writes files that an edit reads at the same time.
    return worklets ? enqueue(make) : make();
  };
  const getAsset = route => states.get(route.platform)?.assets.get(route.asset);
  async function current(platform) {
    try { return states.get(platform) ?? await fresh(platform); }
    catch (error) {
      console.error('[Rattlepack] '+error.message);
      throw Object.assign(error,{response:response(error.message)});
    }
  }
  const transport = await listen({port, lan, root, main:expo && entry, getAsset, getMap, getScript:symbols.script, getDevTools:createDevTools(root),
    symbolicate:symbols.symbolicate, getBundle:route => enqueue(async () => {
    if (route.entry !== entry) throw Error('Unexpected entry');
    const state = await current(route.platform);
    if (state.dirty) {
      state.code = link(state.entryId,state.sections,state.refs);
      state.dirty = false;
    }
    const {revision,entryId,refs,sections} = state;
    const end = host => ending({...route,host,revision},state.hooks);
    const kept = {...sections,modules:sections.modules.slice()};
    symbols.served(route.platform,state,mapped(route.platform),host=>link(entryId,kept,refs)+end(host));
    return {revision,code:state.code+end(route.host)};
  })});

  async function apply(paths) {
    for (const [platform,state] of states) {
      const changed = new Set([...(state.failed ?? []), ...paths.filter(file=>relevant(state,file))]);
      if (!changed.size) continue;
      for (const file of state.sheets) changed.add(file);
      try {
        if ([...changed].some(file=>state.babel?.inputs.has(file))) {
          await compilers.get(platform)?.close();
          compilers.delete(platform);
        }
        const message = await settled(changed, async () => {
          const patched = await patch(state,[...changed]);
          if (!patched) return compare(state,await fresh(platform));
          for (const file of changed) track(file);
          return patched;
        });
        const {error} = state, next = states.get(platform);
        state.failed = state.error = null;
        if (message?.type === 'unchanged') {
          // Undoing a mistake leaves nothing to update, but the app still shows it.
          if (error) transport.broadcast({entry,platform,type:'clear'});
          continue;
        }
        if (message) symbols.updated(next,[...(message.added ?? []),...message.modules],mapped(platform));
        transport.broadcast({entry,platform,revision:next.revision,...(message ?? {type:'reload'})});
      } catch (error) {
        state.failed = changed;
        // One save can arrive as several events.
        if (state.error === error.message) continue;
        state.error = error.message;
        console.error('[Rattlepack] '+error.message);
        transport.broadcast({entry,platform,type:'error',message:logBox(error.message)});
      }
    }
  }
  const change = paths => enqueue(()=>apply(paths));
  function observe(dir,file) {
    if (closing || file && /(^|\/)(\.git|\.darwin|node_modules)(\/|$)/.test(file)) return;
    if (file && /(^|\/)(\.watchman-cookie-|\.metro-health-check|\.DS_Store)/.test(file)) return;
    pending.add(file ? path.join(dir,file) : dir);
    if (!timer) timer = setTimeout(() => {
      timer = null;
      if (queued) return;
      queued = true;
      // Read the set when the work starts, so that events arriving during a
      // build share one rebuild.
      enqueue(() => {
        queued = false;
        const batch = [...pending];
        pending.clear();
        return apply(batch);
      }).catch(console.error);
    },2);
  }
  async function close() {
    closing = true;
    clearTimeout(timer);
    for (const watcher of watchers) watcher.close();
    for (const watcher of fast.values()) watcher.close();
    fast.clear();
    for (const [file,notify] of polls) fs.unwatchFile(file,notify);
    polls.clear();
    await transport.close();
    await work;
    for (const worker of compilers.values()) await worker.close();
  }
  try {
    if (watch) {
      const roots = [root,...watchFolders].map(x=>fs.realpathSync(x))
        .sort((a,b)=>a.length-b.length);
      for (const [i,dir] of roots.entries()) {
        if (roots.slice(0,i).some(p=>dir===p || dir.startsWith(p+path.sep))) continue;
        try {
          const watcher = fs.watch(dir,{recursive:true},(_,file)=>observe(dir,file));
          watchers.push(watcher);
          watcher.on('error', error => {
            if (fallback(error)) return;
            console.error(error);
            close().catch(console.error);
          });
        } catch (error) {
          if (!fallback(error)) throw error;
          break;
        }
      }
    }
    return {entry,port:transport.port,send:transport.send,change,close};
  } catch (error) { await close(); throw error; }
}
module.exports = {start,patch,inverseFor};
