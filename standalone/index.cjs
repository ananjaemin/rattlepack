'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {discover} = require('../graph/index.cjs');
const {openCache,cached} = require('./cache.cjs');
const {prelude} = require('./runtime.cjs');
const expoApp = require('./expo.cjs');
const {contextModule} = require('./context.cjs');
const nativewind = require('./nativewind.cjs');
const {likely} = require('./shortcut.cjs');
const workersFor = require('./workers.cjs');
const {spec} = require('./codegen.cjs');
const {link} = require('../bundle/link.cjs');
const {packageDir} = require('../bundle/packages.cjs');
const {indexedMap} = require('../bundle/sources.cjs');
const {at} = require('../transform/calls.cjs');

const metroDependency = /[/\\]node_modules[/\\](metro(?:-[^/\\]+)?|@react-native[/\\]metro-[^/\\]+)[/\\]/;
const media = /\.(png|jpe?g|webp|gif|bmp|avif|heic|svg|psd|ttf|otf|woff2?|m4v|mov|mpe?g|webm|mp[34]|aac|aiff|caf|m4a|wav|xml|html|pdf|ya?ml|zip|db)$/i;
// React Native's code generator and Flow's parser take a while to load. This finds
// most of the files that need them.
const lowered = /^[ \t]*(?:export\s+(?:default\s+)?)?(?:component|hook|enum)\s+\w+\s*[({<]|^[ \t]+[\w$]+\??:\s*(?:\?\s*)?component\s*[(<]|\bmatch\s*\(.*\)\s*\{\s*$/m;
const flow = source=>spec.test(source) || source.includes('@flow') && (lowered.test(source) || source.includes('Platform.select'));
const workletFile = /\/react-native-worklets\/\.worklets\/(\d+)\.js$/;
function swcHelper(request) {
  return /^@swc\/helpers\/_\/_[a-z0-9_]+$/.test(request) ? require.resolve(request) : null;
}
function bootstrap(root) {
  const app = createRequire(path.join(root,'package.json'));
  try { app.resolve('react-native/package.json'); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return []; throw error; }
  const polyfills = packageDir(root,'@react-native/js-polyfills');
  return [path.join(polyfills,'console.js'),path.join(polyfills,'error-guard.js'),
    app.resolve('react-native/setup-env')].map(file=>fs.realpathSync(file));
}

// The generated view configs depend on the version React Native ships with.
function findCodegen(app) {
  try {
    const file = createRequire(app.resolve('react-native/package.json')).resolve('@react-native/codegen/package.json');
    return {codegen:path.dirname(file),codegenVersion:JSON.parse(fs.readFileSync(file,'utf8')).version};
  } catch (error) { if (error.code === 'MODULE_NOT_FOUND') return {}; throw error; }
}

// JSON.parse rarely says where it stopped. Broken JSON is mostly broken as an
// expression too, and that parser knows.
function position(source,file) {
  const [error] = require('oxc-parser').parseSync('data.js','('+source+'\n)').errors;
  if (!error?.labels[0]) return file+': ';
  const lines = source.slice(0,error.labels[0].start-1).split('\n');
  return at(file,{line:lines.length,column:lines.at(-1).length});
}

function special(file,root,platform,expo) {
  if (file.endsWith('.json')) {
    const source = fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'');
    // Preserve numeric spelling (including -0), quoted whitespace and escapes.
    // JSON.parse treats __proto__ as data while object literals do not.
    try { JSON.parse(source); }
    catch (error) { throw Error(position(source,file)+error.message); }
    if (!source.includes('__proto__') && !source.includes('\\u') && !/[\u2028\u2029]/.test(source)) {
      const literal = source.replace(/"(?:[^"\\]|\\.)*"|\s+/g,token=>token[0]==='"'?token:'');
      return {code:'__d(function(g,r,d,a,m){m.exports='+literal+'});',dependencies:[]};
    }
    return {code:'__d(function(g,r,d,a,m){m.exports=JSON.parse('+JSON.stringify(source)+')});',dependencies:[]};
  }
  const {assetData} = require('./assets.cjs');
  const asset = assetData(file,root,platform,expo);
  const {files,fileSystemLocation,...descriptor} = asset;
  return {asset,dependencies:[{request:'react-native/asset-registry',mode:'require',key:'registry'}],
    code:'__d(function(g,r,d,a,m,e,ids){m.exports=r(ids[0]).registerAsset('+JSON.stringify(descriptor)+')});'};
}

// A running app knows its modules by number. `ids` keeps those of earlier builds,
// or an added import would renumber every module after it.
function orderedModules(found,roots,worklets,ids = new Map()) {
  const seen = new Set(), ordered = [];
  function add(file) {
    if (seen.has(file)) return;
    seen.add(file);
    ordered.push(found.get(file));
    if (ids.has(file)) return;
    let id = ids.size;
    if (worklets) {
      if (/\/react-native-worklets\/(src\/index\.ts|lib\/module\/index\.js)$/.test(file)) id = -2;
      const hash = file.match(workletFile);
      if (hash) id = Number(hash[1]);
    }
    ids.set(file,id);
  }
  for (const file of roots) add(file);
  for (const mod of ordered) for (const edge of mod.dependencies) add(edge.path);
  return {ids,ordered};
}

function assemble(found,main,roots,{root,dev,sourceMap,sourceMapUrl,capture,worklets,late=[],expo,ids:kept,replay,linker=link}) {
  const {ids,ordered} = orderedModules(found,[main,...roots],worklets,kept);
  if (worklets || kept) ordered.sort((a,b)=>ids.get(a.path)-ids.get(b.path));
  // Only a build with the usual numbers can stand in for a later one.
  const usual = !kept || [...orderedModules(found,[main,...roots],worklets).ids].every(([file,id])=>ids.get(file)===id);
  if (!usual) replay = null;
  const refs = new Map(), deps = new Map(), assets = [];
  const sections = {pre:prelude(dev,expo && expoApp.prelude(expo)),modules:[],
    post:[...roots,main].map(file=>(worklets && file!==main && !late.includes(file) ? '__s(' : '__r(')+ids.get(file)+');').join('\n')};
  for (const mod of ordered) {
    const {output,path:file} = mod;
    const id = ids.get(file);
    const targets = mod.dependencies.map(edge=>ids.get(edge.path));
    refs.set(id,targets);
    if (output.asset) assets.push(output.asset);
    const name = dev ? ','+JSON.stringify(path.relative(root,file)) : '';
    const code = output.code.slice(0,-2)+','+id+','+JSON.stringify(targets)+name+');';
    sections.modules.push([id,code]);
    if (capture) deps.set(file,{path:file,output:[{data:{rattle:output.local,styles:output.styles,code:output.code}}],
      dependencies:new Map(mod.dependencies.map(edge=>[edge.key,edge]))});
  }
  if (sourceMap) sections.post += '\n//# sourceMappingURL='+(sourceMapUrl || encodeURIComponent(path.basename(sourceMap)));
  capture?.({sections,graph:{dependencies:deps},opts:{createModuleId:file=>ids.get(file)},main,roots,refs});
  if (replay) return replay;
  const code = linker(ids.get(main),sections,refs);
  return {code,assets,usual,modules:ordered.length,map:sourceMap ? indexedMap(root,sections.pre.split('\n').length,ordered) : undefined};
}

async function build(options) {
  const ahead = [];
  try { return await run(options,ahead); }
  finally { workersFor.stop(ahead); workersFor.drop(); }
}

// `ahead` takes the workers that start before there is a file for them.
async function run({root,entry,platform,workers,minify,dev,sourceMap,sourceMapUrl,capture,cache,
                      babel,worklets,polyfills,alias,sourceExts,inlineRem,expo:enabled,ids,keep,resetCache,cacheDir=process.env.RATTLEPACK_CACHE_DIR},ahead) {
  const start = performance.now();
  const main = fs.realpathSync(path.resolve(root,entry));
  const roots = bootstrap(root);
  // These run on the main runtime only.
  const late = roots.splice(2);
  const app = createRequire(path.join(root,'package.json'));
  let workletsDir;
  if (worklets) {
    workletsDir = path.dirname(app.resolve('react-native-worklets/package.json'));
    roots.unshift(path.join(workletsDir,'bundleMode/polyfills/prepareBundleMode.js'));
    babel = true;
  }
  const inputs = new Set();
  let expo, packages;
  if (enabled ?? expoApp.usesExpo(root)) {
    expo = expoApp.settings({root,dev,platform,inputs});
    packages = expoApp.linked(root,platform);
    packages.catch(()=>{});
    const around = expoApp.bootstrap(root);
    roots.push(...around.before);
    late.push(...around.after);
    babel = true;
    sourceExts ??= expoApp.sourceExts;
  }
  roots.push(...(polyfills ?? []).map(file=>fs.realpathSync(app.resolve(file))));
  if (expo) expo.scripts = [...roots];
  roots.push(...late);
  const options = {dev,minify,platform,sourcemap:!!sourceMap,babel,worklets,root,late,expo,inlineRem,...findCodegen(app)};
  const bypass = babel && process.env.RATTLEPACK_BABEL_CACHE==='0';
  if (bypass) cacheDir = false;
  if (expo) {
    // The scan takes about as long as loading Babel with Expo's preset. The first
    // build of an app is large enough for all workers.
    const cold = !cache?.transforms && (resetCache || cacheDir===false || !cached(root,options,cacheDir));
    if (cold) for (let i = 0; i < workers; i++) ahead.push(workersFor.start({...options,warm:main}));
    expo.linked = await packages;
  }
  const store = await openCache(root,{...options,main,roots,alias,sourceExts,url:sourceMap && (sourceMapUrl || path.basename(sourceMap))},
    cacheDir,bypass ? null : cache?.transforms,resetCache);
  const session = cache?.watch;
  for (const file of inputs) store.inputs.add(file);
  const route = expoApp.router(root,alias,expo,dev);
  const styles = nativewind.styles(options);
  if (session) Object.assign(session,{options,route,sourceExts,styles});
  const previous = store.replay();
  if (previous) {
    if (cache) cache.transforms = previous;
    let {found,result} = previous.snapshot;
    if (capture || !result) result = assemble(found,main,roots,{root,dev,sourceMap,sourceMapUrl,capture,worklets,late,expo,ids,replay:result});
    return {...result,options,styles,inputs:babel && store.inputs,engine:'standalone',transformed:0,hits:previous.entries.size,mapHit:!!sourceMap,
      timings:{replay:true,total:+(performance.now()-start).toFixed(2)}};
  }
  const observed = new Set([main,...roots]);
  const stats = {parsed:0,reused:0};
  const sheets = [];
  const ready = performance.now();
  const found = await discover(main,platform,workers,null,stats,session,{
    roots,observe:store.observe,known:store.known,answers:store.answers,route,sourceExts,closest:!!expo,inputs:store.inputs,
    prepare(file) {
      observed.add(file);
      if (media.test(file) || file.endsWith('.json')) return {result:special(file,root,platform,!!expo)};
      if (styles.match(file)) {
        // Tailwind reads the whole app, so the rest of the graph does not wait.
        const output = {dependencies:styles.dependencies()};
        const sheet = styles.compile(file).then(result=>{
          Object.assign(output,result.output);
          for (const input of result.inputs) observed.add(input);
        });
        sheet.catch(()=>{});
        sheets.push(sheet);
        return {result:output};
      }
      if (metroDependency.test(file))
        throw Error('Unsupported Metro-specific dependency: '+file);
      return store.read(file);
    },
    save:store.save,
    context(origin,context,names) {
      const observe = dir=>{ store.context(dir); names(dir); };
      const source = new RegExp('\\.(?:'+[...(sourceExts ?? ['js','jsx','json','ts','tsx']),'cjs','mjs'].join('|')+')$');
      return contextModule(path.resolve(path.dirname(origin),context.directory),context,
        file=>source.test(file) || expo && expoApp.envFile.test(file),file=>media.test(file),observe);
    },
    missing(origin,request) {
      // Babel writes new modules after the resolver has indexed this directory.
      if (worklets && /^react-native-worklets\/\.worklets\/\d+\.js$/.test(request)) {
        return fs.realpathSync(path.join(workletsDir,'.worklets',path.basename(request)));
      }
      const helper = swcHelper(request);
      if (helper) return helper;
      if (!media.test(request) || !/^[./]/.test(request)) return null;
      // An image can exist only as name@2x.png.
      const file = path.resolve(path.dirname(origin),request);
      if (require('./assets.cjs').densities(file,platform).size) return file;
      // An optional image can still appear.
      observed.add(path.dirname(file));
      return null;
    },
    tool(file,source) {
      if (flow(source)) return 'flow';
      if (babel && likely(source,file)) return 'babel';
    },
    keep:babel && keep,
    worker:()=>ahead.pop() ?? workersFor.start(options),
  });
  await Promise.all(sheets);
  const graphDone = performance.now();
  const result = assemble(found,main,roots,{root,dev,sourceMap,sourceMapUrl,capture,worklets,late,expo,ids});
  const linked = performance.now();
  for (const asset of result.assets) {
    for (const file of asset.files) observed.add(file);
  }
  const state = store.commit({found,result:result.usual ? result : null},observed,result.assets);
  if (cache && !bypass) cache.transforms = state;
  const end = performance.now();
  const ms = (a,b)=>+(b-a).toFixed(2);
  return {...result,options,styles,inputs:babel && store.inputs,engine:'standalone',hits:stats.reused,transformed:stats.parsed,
    timings:{startup:ms(start,ready),graphAndTransforms:ms(ready,graphDone),
      linkAndMap:ms(graphDone,linked),cacheWrite:ms(linked,end),total:ms(start,end)}};
}
module.exports = {build,media,workletFile,assemble,metroDependency,orderedModules,swcHelper};
