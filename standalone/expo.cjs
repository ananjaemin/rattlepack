'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {aliases} = require('../graph/index.cjs');
const {readPaths,expandPaths} = require('./tsconfig.cjs');

// Everything an Expo app needs beyond React Native. Expo's own packages decide
// what they can: its app config, its .env files, its preset and which copy of a
// native module gets linked.

const sourceExts = ['ts','tsx','mjs','js','jsx','json','cjs','scss','sass','css'];
const babelConfigs = ['.babelrc',...['js','cjs','mjs','json','cts'].map(ext=>'.babelrc.'+ext),
  ...['js','cjs','mjs','json','cts','ts','mts'].map(ext=>'babel.config.'+ext)];
const appConfigs = ['app.json','app.config.json',...['js','cjs','mjs','ts','cts','mts'].map(ext=>'app.config.'+ext)];
const envFile = /\/\.env(\.(development|production))?(\.local)?$/;
const file = /^[\\/]|^\.\.?(?:$|[\\/])/;

// These have one copy in an app, native or not.
const single = ['react','react-dom','react-native','react-native-web','react-native-webview','@expo/dom-webview',
  'expo-asset','expo-constants','expo-file-system','expo-font','expo-keep-awake','expo-modules-core',
  'react-native-gesture-handler','react-native-reanimated','@react-navigation/core','@react-navigation/native'];

function readPackage(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')); }
  catch (error) { if (error.code==='ENOENT') return {}; throw error; }
}

function usesExpo(root) {
  const {dependencies,devDependencies} = readPackage(root);
  return !!(dependencies?.expo || devDependencies?.expo);
}

function find(load,request) {
  try { return load.resolve(request); }
  catch (error) { if (/^(MODULE_NOT_FOUND|ERR_PACKAGE_PATH_NOT_EXPORTED)$/.test(error.code)) return null; throw error; }
}

// pnpm only links what a package declares, so ask the packages that do.
function tools(root) {
  const app = createRequire(path.join(root,'package.json'));
  const manifest = find(app,'expo/package.json');
  if (!manifest) throw Error('Cannot find expo. Install the dependencies of the app.');
  const {version} = JSON.parse(fs.readFileSync(manifest,'utf8'));
  if (parseInt(version,10)<58) throw Error('Expo SDK 58 or newer is needed, found expo '+version+
    '. Update Expo, or set "expo": false in rattlepack.json to build this app as plain React Native.');
  const expo = createRequire(manifest);
  const cli = createRequire(expo.resolve('@expo/cli/package.json'));
  const metro = createRequire(expo.resolve('@expo/metro-config/package.json'));
  return {app,expo,cli,metro,version,dir:path.dirname(manifest)};
}

function stamps(root,names) {
  return names.map(name=>{
    const stat = fs.statSync(path.join(root,name),{bigint:true,throwIfNoEntry:false});
    return stat ? stat.ino+':'+stat.mtimeNs+':'+stat.size : '';
  }).join();
}

// Looks through every installed package, so repeat it only after an install.
const scans = new Map();
async function linked(root,platform,expo) {
  const key = stamps(root,['package.json','node_modules','modules','package-lock.json','yarn.lock',
    'pnpm-lock.yaml','bun.lock','bun.lockb','react-native.config.js','node_modules/.package-lock.json','node_modules/.modules.yaml']);
  const name = root+'\0'+platform;
  if (scans.get(name)?.key!==key) {
    const linking = expo('expo/internal/unstable-autolinking-exports');
    const found = await linking.scanDependencyResolutionsForPlatform(
      linking.makeCachedDependenciesLinker({projectRoot:root}),platform,single);
    scans.set(name,{key,found:Object.fromEntries(Object.values(found).filter(Boolean)
      .map(({name,path})=>[name,path]).sort(([a],[b])=>a<b?-1:1))});
  }
  return scans.get(name).found;
}

// Packages that Expo's own code imports although the app does not have them.
function fallbacks({app,expo}) {
  const skip = new Set(['@expo/config','@expo/config-plugins','schema-utils','semver']);
  return ['expo','expo-router'].flatMap(name=>{
    const manifest = find(app,name+'/package.json') ?? find(expo,name+'/package.json');
    if (!manifest) return [];
    const {dependencies={},peerDependencies={},peerDependenciesMeta={}} = JSON.parse(fs.readFileSync(manifest,'utf8'));
    const names = [...Object.keys(dependencies),
      ...Object.keys(peerDependencies).filter(name=>peerDependenciesMeta[name]?.optional)];
    return [{dir:path.dirname(manifest),names:names.filter(name=>!skip.has(name))}];
  });
}

// An app config can read variables, so Expo sees the ones of this build. They
// are gone again before other work runs.
function withEnv(values,action) {
  const before = {...process.env};
  Object.assign(process.env,values);
  try { return action(); }
  finally {
    for (const name of Object.keys(process.env)) if (!Object.hasOwn(before,name)) delete process.env[name];
    Object.assign(process.env,before);
  }
}

function readEnv(root,mode,load) {
  const {env} = load('@expo/env').parseProjectEnv(root,{mode,silent:true,systemEnv:{...process.env}});
  // A variable of the shell wins over a file.
  const values = Object.fromEntries(Object.entries(env).filter(([name])=>process.env[name]===undefined));
  if (process.env.EXPO_PUBLIC_PROJECT_ROOT===undefined) values.EXPO_PUBLIC_PROJECT_ROOT ??= root;
  const visible = {...process.env,...values};
  const names = Object.keys(visible).filter(name=>name.startsWith('EXPO_PUBLIC_')).sort();
  return {values:{...values,NODE_ENV:mode,BABEL_ENV:mode},
    // Development reads the .env files in the app. These have no file.
    fixed:names.filter(name=>!Object.hasOwn(env,name) || !Object.hasOwn(values,name)),
    visible:Object.fromEntries(names.map(name=>[name,visible[name]]))};
}

function forPlatform(value,platform) {
  return value && typeof value==='object' ? value[platform] ?? value.default : value;
}

// What one build of an Expo app depends on, as plain data. It is part of the
// cache key and goes to the workers. `inputs` collects the files it comes from.
async function settings({root,dev,platform,inputs}) {
  const {app,expo,cli,metro,version} = tools(root);
  const mode = dev ? 'development' : 'production';
  for (const name of [...appConfigs,'.env','.env.local','.env.'+mode,'.env.'+mode+'.local']) inputs.add(path.join(root,name));
  const env = readEnv(root,mode,cli);
  const config = expo('@expo/config');
  const {exp} = withEnv(env.values,()=>config.getConfig(root,{skipSDKVersionRequirement:true}));
  const {experiments={},extra} = exp;
  for (const name of ['reactServerComponentRoutes','reactServerFunctions'])
    if (experiments[name]) throw Error('experiments.'+name+' in the app config is not supported');
  const router = extra?.router ?? {};
  const asyncRoutes = forPlatform(router.asyncRoutes,platform);
  const configs = new Set();
  const paths = experiments.tsconfigPaths===false ? null : readPaths(root,configs);
  for (const file of configs) inputs.add(file);
  const extend = babelConfigs.map(name=>path.join(root,name)).find(file=>fs.existsSync(file));
  const runtime = find(app,'@babel/runtime/package.json');
  return {
    version,mode,paths,env:env.values,
    // Only a development bundle carries these.
    public:dev ? {visible:env.visible,fixed:env.fixed} : null,
    linked:await linked(root,platform,app),
    fallbacks:fallbacks({app,expo}),
    icons:!!find(app,'@expo/vector-icons/package.json'),
    babel:find(app,'@babel/core') ?? metro.resolve('@babel/core'),
    parseEnv:cli.resolve('@expo/env'),
    extend,preset:extend ? null : find(expo,'expo/internal/babel-preset') ?? app.resolve('expo/internal/babel-preset'),
    caller:{
      name:'metro',bundler:'metro',platform,isServer:false,isReactServer:false,
      baseUrl:typeof experiments.baseUrl==='string' ? experiments.baseUrl.trim() : '',
      routerRoot:router.root ?? (fs.existsSync(path.join(root,'src/app')) ? 'src/app' : 'app'),
      isDev:dev,supportsStaticESM:true,asyncRoutes:dev && (asyncRoutes===true || asyncRoutes===mode) || undefined,
      engine:'hermes',projectRoot:root,isHMREnabled:true,
      supportsReactCompiler:!!experiments.reactCompiler || undefined,
      babelRuntimeVersion:runtime ? JSON.parse(fs.readFileSync(runtime,'utf8')).version : undefined,
    },
  };
}

// The modules around React Native's own bootstrap.
function bootstrap(root) {
  const {app} = tools(root);
  const real = file=>file && fs.realpathSync(file);
  return {before:[app.resolve('expo/virtual/streams.js')].map(real),
    after:[app.resolve('expo/build/winter'),find(app,'@expo/metro-runtime')].filter(Boolean).map(real)};
}

function defaultEntry(root,platform) {
  return createRequire(tools(root).expo.resolve('@expo/config/package.json'))('@expo/config/paths').resolveEntryPoint(root,{platform});
}

// Which places to look for a request, in order. None means an empty module.
function router(root,alias,expo,dev) {
  const rename = aliases(alias);
  const direct = (from,request)=>[{from,request}];
  if (!expo) return (origin,request)=>direct(origin,rename(request));
  const below = (request,name)=>request===name || request.startsWith(name+'/');
  const home = path.join(root,'package.json');
  return (origin,request)=>{
    const renamed = rename(request);
    if (renamed!==request) return direct(origin,renamed);
    if (dev) {
      // React picks one of its two builds at run time.
      if (origin.includes('/node_modules/react-native/') && /([\\/]ReactFabric|ReactNativeRenderer)-prod/.test(request)) return [];
      if (/\.production(\.min)?\.js$/.test(request) && /\/node_modules\/(react[-/]|scheduler\/)/.test(origin)) return [];
    }
    if (request==='../../App' && /\/node_modules\/expo\/AppEntry\.js$/.test(origin))
      return [...direct(origin,request),...direct(home,'./App')];
    if (file.test(request)) return direct(origin,request);
    const found = [];
    if (expo.paths && !origin.includes('/node_modules/'))
      for (const target of expandPaths(expo.paths,request)) found.push({from:origin,request:target});
    if (expo.icons && below(request,'react-native-vector-icons'))
      return [...found,{from:origin,request:'@expo/vector-icons'+request.slice('react-native-vector-icons'.length)}];
    if (/^(@react-native\/assets-registry\/registry|react-native\/Libraries\/Image\/AssetRegistry)(\.js)?$/.test(request))
      request = 'react-native/asset-registry';
    const name = request.split('/',request[0]==='@' ? 2 : 1).join('/');
    if (Object.hasOwn(expo.linked,name))
      return [...found,{from:path.join(expo.linked[name],'package.json'),request}];
    found.push({from:origin,request});
    if (!origin.startsWith(root+path.sep)) found.push({from:home,request});
    const owner = expo.fallbacks.find(({names})=>names.includes(name));
    if (owner) found.push({from:path.join(owner.dir,'package.json'),request});
    return found;
  };
}

// Files whose content Expo generates or leaves out of an app.
function replace(file,source,{root,dev,platform,expo}) {
  if (file.endsWith('/expo/build/async-require/hmr.js')) return require('./vendor.cjs').bridge;
  if (/\.(s?css|sass)$/.test(file))
    return /\.module(\.(native|ios|android|web))?\.(css|s[ac]ss)$/.test(file) ? 'module.exports={ unstable_styles: {} };' : '';
  const relative = path.relative(root,file);
  if (new RegExp('^app/\\+html(\\.'+platform+')?\\.([tj]sx?|[cm]js)?$').test(relative) ||
      /\+(api(\.(native|ios|android|web))?|middleware)\.[tj]sx?$/.test(relative)) return '';
  if (envFile.test(file)) {
    const values = Object.entries(require(expo.parseEnv).parseEnv(source)).filter(([name])=>name.startsWith('EXPO_PUBLIC_'));
    return 'export default '+JSON.stringify(Object.fromEntries(values))+';';
  }
  if (!/\/expo\/virtual\/env\.js$/.test(file)) return source;
  if (!dev) return `export const env = new Proxy({}, {get(target,key) {
  throw Error('Attempting to access internal environment variable "'+String(key)+'" is not supported in production bundles. Environment variables should be inlined in production by Babel.');
}});`;
  return `const files = require.context(${JSON.stringify(path.relative(path.dirname(file),root))},false,/^\\.\\/\\.env/);
let values = process.env;
if (files.keys().length) {
  values = {};
  for (const file of ['.env','.env.development','.env.local','.env.development.local'])
    Object.assign(values,files(file)?.default);
  for (const key of process.env[Symbol.for('expo.env.overrides')] ?? []) values[key] = process.env[key];
}
export const env = values;`;
}

// Runs before the first module.
function prelude({public:env}) {
  let code = 'globalThis.$$require_external=function(id){throw Error("Node.js standard library module "+id+" is not available in this JavaScript environment")};\n';
  if (env) code += 'Object.assign(process.env,'+JSON.stringify(env.visible)+');\n'+
    'Object.defineProperty(process.env,Symbol.for("expo.env.overrides"),{configurable:true,value:'+JSON.stringify(env.fixed)+'});\n';
  return code;
}

module.exports = {usesExpo,settings,bootstrap,defaultEntry,router,replace,prelude,sourceExts,envFile};
