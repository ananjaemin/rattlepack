'use strict';
const {parseArgs} = require('node:util');
const path = require('node:path');
const fs = require('node:fs');
const {checkOutputs,mapUrl,protectSources} = require('./paths.cjs');
const {createBundler} = require('./index.cjs');
const {ignoredConfig,unwatched,warn} = require('./warnings.cjs');
const {readConfig} = require('./config.cjs');
const {ahead} = require('./ahead.cjs');
const {packageDir} = require('./packages.cjs');
const {usesExpo,defaultEntry} = require('../standalone/expo.cjs');

function write(output, data) {
  const dir = path.dirname(output);
  fs.mkdirSync(dir, {recursive:true});
  const stage = fs.mkdtempSync(path.join(dir, '.rattlepack-'));
  try {
    fs.writeFileSync(path.join(stage, 'output'), data);
    fs.renameSync(path.join(stage, 'output'), output);
  } finally {
    fs.rmSync(stage, {recursive:true, force:true});
  }
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals:true, allowNegative:true, options:{
    root:{type:'string', default:'.'}, platform:{type:'string', default:'ios'},
    workers:{type:'string', default:'4'}, out:{type:'string'}, map:{type:'string'},
    hbc:{type:'string'},'hbc-map':{type:'string'},'hbc-compact':{type:'boolean'},
    babel:{type:'boolean'},worklets:{type:'boolean'},polyfill:{type:'string',multiple:true},
    engine:{type:'string',default:'rattle'}, 'watch-folder':{type:'string',multiple:true}, assets:{type:'string'}, 'asset-catalog':{type:'string'}, watch:{type:'boolean'}, dev:{type:'boolean'}, minify:{type:'boolean'}, 'reset-cache':{type:'boolean'},
  }});
  if (!values.out || positionals.length > 1)
    throw Error('Usage: rattlepack bundle [ENTRY] --out FILE [--root DIR --platform ios --engine metro|rattle --assets DIR --asset-catalog DIR --map FILE --hbc FILE --hbc-map FILE --hbc-compact --babel --worklets --polyfill MODULE --dev --no-minify --reset-cache --watch]');
  if (values['hbc-compact'] && !values.hbc) throw Error('--hbc-compact requires --hbc FILE');
  if (values['hbc-map'] && !(values.hbc && values.map)) throw Error('--hbc-map requires --hbc FILE and --map FILE');
  if (values['asset-catalog'] && (!values.assets || values.platform!=='ios'))
    throw Error('--asset-catalog requires --assets DIR and --platform ios');
  if (values.engine==='metro' && (values.babel || values.worklets || values.polyfill))
    throw Error('Metro uses its own Babel and polyfill configuration');
  const root = fs.realpathSync(values.root);
  // Metro reads its own configuration.
  const {alias,sourceExts,inlineRem,watchFolders,polyfills,expo=usesExpo(root)} =
    values.engine==='metro' ? {watchFolders:[],polyfills:[],expo:false} : readConfig(root);
  const folders = [...watchFolders,...(values['watch-folder'] ?? []).map(dir=>fs.realpathSync(dir))];
  const entry = positionals[0] ?? (expo ? defaultEntry(root,values.platform) : 'index.js');
  const out = path.resolve(values.out);
  const sourceMap = values.map && path.resolve(values.map);
  const assets = values.assets && path.resolve(values.assets);
  const catalog = values['asset-catalog'] && path.resolve(values['asset-catalog']);
  const hbc = values.hbc && path.resolve(values.hbc);
  const hbcMap = values['hbc-map'] && path.resolve(values['hbc-map']);
  const outputs = [out, sourceMap, assets,hbc,hbcMap].filter(Boolean);
  checkOutputs(path.resolve(root, entry), outputs);
  process.chdir(root);
  if (values.engine!=='metro') warn(ignoredConfig(root,{babel:values.babel || values.worklets || expo}));
  const build = createBundler(root);
  const options = {root,entry,babel:values.babel,worklets:values.worklets,alias,sourceExts,inlineRem,expo,
      polyfills:[...polyfills,...(values.polyfill ?? [])],
      sourceMapUrl: sourceMap && mapUrl(out,sourceMap),
      restoreGraph: graph => {
        protectSources(graph,[out,sourceMap,hbc,hbcMap]);
        warn(outside(graph.dependencies.keys()));
        trackSources(graph,true);
      },
      capture: ({graph}) => {
        protectSources(graph,[out,sourceMap,hbc,hbcMap]);
        if (values.watch) warn(outside(graph.dependencies.keys()));
        if (session) trackSources(graph);
      },
      engine:values.engine, platform: values.platform, workers: Number(values.workers),
      dev: !!values.dev, minify: values.minify ?? !values.dev, resetCache: values['reset-cache'], sourceMap, assets: !!assets};
  const session = values.watch && ['rattle','standalone'].includes(values.engine) &&
    !values.dev && process.env.RATTLEPACK_VERIFY_CONTENT!=='1' &&
    process.env.RATTLEPACK_BABEL_CACHE!=='0' ?
    require('./incremental.cjs').incremental(options,{reuseOutput:true}) : null;
  let saved;
  async function emit(files) {
    const start = performance.now();
    const result = session ? await session.build(files) : await build(options);
    if (values.watch && stopped) return;
    const binary = hbc && require('./hermes.cjs').bytecode(root,result.code,
      {compact:values['hbc-compact'],map:!!hbcMap,platform:values.platform,reset:values['reset-cache']});
    // An edit that keeps the graph also keeps this list.
    const copied = result.assets && result.assets === saved && fs.existsSync(catalog ?? assets);
    if (assets && !copied && !catalog && result.engine === 'standalone') {
      require('../standalone/assets.cjs').copyAssets(result.assets,values.platform,assets);
    } else if (assets && !copied) {
      const plugin = packageDir(root,'@react-native/community-cli-plugin');
      const save = require(path.join(plugin, 'dist/commands/bundle/saveAssets.js')).default;
      await save(result.assets, values.platform, assets, catalog);
    }
    saved = result.assets;
    if (hbc) write(hbc,binary.data);
    if (hbcMap) write(hbcMap,require('./compose.cjs').compose(result.map,binary.map));
    if (sourceMap) write(sourceMap, result.map);
    write(out, result.code);
    if (session) result.timings.emitTotal = +(performance.now()-start).toFixed(2);
    console.log(JSON.stringify({engine:result.engine ?? 'metro',timings:result.timings,platform: values.platform, modules: result.modules, transformed:result.transformed, transformHits: result.hits, mapHit: result.mapHit, bytes: Buffer.byteLength(result.code), hbc, hbcBytes:binary?.data.length, hbcCached:binary?.cached, out}));
  }
  if (!values.watch) return emit();
  const config = values.engine === 'metro' ? await require(packageDir(root,'metro')).loadConfig({cwd: root}) :
    {projectRoot:root,watchFolders:folders};
  const roots = [root, config.projectRoot, ...config.watchFolders]
    .map(file => fs.realpathSync(file)).sort((a,b) => a.length - b.length)
    .filter((file,i,all) => !all.slice(0,i).some(p => file === p || file.startsWith(p + path.sep)));
  checkOutputs(path.resolve(root, entry), outputs, roots);
  const outside = unwatched(roots);
  // Bound the number of direct file handles. The recursive watchers still
  // cover the whole project, new files and atomic replacements.
  const direct = new Map();
  const inodes = new Map();
  const notified = new Map();
  function signature(file) {
    const stat = fs.statSync(file,{bigint:true});
    return [stat.ino,stat.ctimeNs,stat.mtimeNs,stat.size].join(':');
  }
  function trackSources(graph, reuse = false) {
    if (stopped) return;
    for (const [file,watcher] of direct) {
      if (reuse && graph.dependencies.has(file)) continue;
      watcher.close();
      direct.delete(file);
      inodes.delete(file);
    }
    const added = [];
    // A recursive notification for this save can arrive after a relink.
    // Preserve dispatched versions when replacing direct watch handles.
    for (const file of graph.dependencies.keys()) {
      if (direct.size>=256) break;
      if (direct.has(file)) continue;
      if (!/\.[cm]?[jt]sx?$/.test(file) || file.includes('/node_modules/') ||
          !roots.some(dir=>file.startsWith(dir+path.sep))) continue;
      try {
        const stamp = signature(file);
        inodes.set(file,fs.statSync(file,{bigint:true}).ino);
        const watcher = fs.watch(file,event=>onChange(path.dirname(file),event,path.basename(file)));
        direct.set(file,watcher);
        added.push([file,stamp]);
        watcher.on('error',()=>watcher.close());
      } catch { /* Recursive watcher remains active. */ }
    }
    for (const file of notified.keys()) if (!direct.has(file)) notified.delete(file);
    // Node registers a file watch on the next poll, so a save before that
    // sends no direct event. Compare again once the loop has polled.
    if (added.length) setImmediate(()=>setImmediate(()=>{
      for (const [file,stamp] of added) {
        let current;
        try { current = signature(file); } catch { /* Removed since. */ }
        if (current!==stamp) onChange(path.dirname(file),'rename',path.basename(file));
      }
    }));
  }
  let running = false;
  let pending = false;
  let timer, stopped = false;
  let files = new Set();
  async function rebuild() {
    if (running) { pending = true; return; }
    running = true;
    do {
      pending = false;
      clearTimeout(timer);
      const batch = files;
      files = new Set();
      // Truncate and write can send separate events. Record the version
      // actually dispatched after debounce, not the first notification.
      for (const file of batch ?? []) {
        if (!direct.has(file)) continue;
        try { notified.set(file,signature(file)); }
        catch { notified.delete(file); }
      }
      try { await emit(batch); }
      catch (error) { console.error(error.message); }
    } while (pending && !stopped);
    running = false;
  }
  // macOS can deliver thousands of historical installation events after
  // attaching a recursive watcher. For deleted paths check the nearest
  // surviving ancestor, whose metadata changes on removal.
  const attached = Date.now();
  function historical(file) {
    try {
      for (;;) {
        const stat = fs.lstatSync(file,{throwIfNoEntry:false});
        if (stat) return stat.ctimeMs < attached;
        const parent = path.dirname(file);
        if (file===parent) return false;
        file = parent;
      }
    } catch { return false; }
  }
  // FSEvents merges the creation and first save of a new file into one rename,
  // which can also arrive after that save was built. The path is replaced only
  // when its inode differs from the watched file.
  function replaced(file) {
    try { return fs.lstatSync(file,{bigint:true}).ino !== inodes.get(file); }
    catch { return true; }
  }
  function onChange(dir, event, file) {
    if (file && values.worklets && /(?:^|\/)react-native-worklets\/\.worklets(?:\/|$)/.test(file)) return;
    if (file && (file.startsWith('.git/') || file.startsWith('node_modules/.cache/'))) return;
    if (stopped) return;
    if (session && file && historical(path.resolve(dir,file))) return;
    const absolute = file && path.resolve(dir,file);
    let debounce = session ? 1 : 80;
    if (event==='rename' && direct.has(absolute) && !replaced(absolute)) event = 'change';
    if (direct.has(absolute) && event==='change') {
      try {
        const stamp = signature(absolute);
        if (notified.get(absolute)===stamp) return;
        if (stamp.endsWith(':0')) debounce = 25;
        notified.set(absolute,stamp);
      } catch { notified.delete(absolute); }
    }
    if (!file || event!=='change') files = null;
    else files?.add(path.resolve(dir,file));
    clearTimeout(timer);
    timer = setTimeout(rebuild, debounce);
  }
  const watchers = [];
  function stop() {
    stopped = true;
    session?.close().catch(console.error);
    for (const watcher of direct.values()) watcher.close();
    for (const watcher of watchers) watcher.close();
    clearTimeout(timer);
    pending = false;
  }
  try {
    for (const dir of roots) watchers.push(fs.watch(dir, {recursive:true}, (event,file)=>onChange(dir,event,file)));
  } catch (error) { stop(); throw error; }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await rebuild();
}
ahead(()=>main().catch(error => {console.error(error.stack); process.exitCode = 1;}));
