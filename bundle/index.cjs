'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {link} = require('./link.cjs');
const {packageDir} = require('./packages.cjs');

// Only reuse a map when every input including module order, original
// content (via Metro's full transform key), URL and ignore policy matches.
// Virtual prelude modules lack a transform key, so compare their full data.
function mapSignature(cache,prepend,graph,opts) {
  const ordered = [...graph.dependencies.values()].sort((a,b)=>
    opts.createModuleId(a.path)-opts.createModuleId(b.path));
  const modules = [...prepend,...ordered];
  const keys = [];
  for (const mod of modules) {
    let key = cache.outputKeys.get(mod.output);
    if (!key) {
      if (keys.length >= prepend.length) return null;
      key = [mod.output,mod.getSource().toString()];
    }
    keys.push([mod.path,key,opts.processModuleFilter(mod),opts.getSourceUrl(mod),
      opts.shouldAddToIgnoreList(mod)]);
  }
  return JSON.stringify([opts.excludeSource,keys]);
}

async function bundle({root, entry = 'index.js', platform = 'ios', workers = 4,
                       minify = true, sourceMap, sourceMapUrl, assets = false, reference = false,
                       cache, engine = 'rattle', dev = false, capture, cacheDir, resetCache=false, babel=false, worklets=false, polyfills=[], alias, sourceExts, inlineRem, expo, ids, keep}) {
  root = fs.realpathSync(root);
  if (!['ios', 'android'].includes(platform)) throw Error('Expected ios or android');
  if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw Error('Expected 1–16 workers');
  if (!reference && (engine === 'rattle' || engine === 'standalone')) {
    return require('../standalone/index.cjs').build({root,entry,platform,workers,minify,dev,
      sourceMap,sourceMapUrl,capture,cache,cacheDir,resetCache,babel,worklets,polyfills,alias,sourceExts,inlineRem,expo,ids,keep});
  }
  const load = createRequire(path.join(packageDir(root,'metro'),'package.json'));
  const version = load('metro/package.json').version;
  if (!version.startsWith('0.88.') && !version.startsWith('0.87.')) throw Error('Expected Metro 0.87.x or 0.88.x, found ' + version);
  const Metro = load('metro');
  const config = await Metro.loadConfig({cwd: root, maxWorkers: workers, resetCache});
  if (!reference && engine !== 'metro') throw Error('Expected rattle or metro engine');
  config.resolver.useWatchman = false;
  config.reporter = {update(event) {
    if (event.type === 'bundling_error') console.error(event.error.message);
  }};
  const before = cache?.hits ?? 0;
  if (cache) {
    // Promote file-store hits too. Metro normally stops at the first hit.
    const stores = config.cacheStores;
    config.cacheStores = [cache, ...stores.map(store => ({
      name: store.name || store.constructor.name,
      async get(key) {
        const value = await store.get(key);
        if (value != null) cache.set(key, value);
        return value;
      },
      set: (key, value) => store.set(key, value),
      clear: () => store.clear(),
    }))];
  }
  let count, signature, mapHit = false, transformed = 0;
  if (!reference) {
    if (config.serializer.customSerializer) throw Error('Custom Metro serializers are unsupported');
    const base = load('metro/private/DeltaBundler/Serializers/baseJSBundle').default;
    config.serializer.customSerializer = (main, prepend, graph, opts) => {
      const sections = base(main, prepend, graph, opts);
      const refs = new Map();
      for (const mod of graph.dependencies.values()) {
        if (mod.output.some(output => output.data.rattle)) transformed++;
        const deps = [];
        for (const dep of mod.dependencies.values()) {
          if (dep.absolutePath != null) deps.push(opts.createModuleId(dep.absolutePath));
        }
        refs.set(opts.createModuleId(mod.path), deps);
      }
      count = sections.modules.length;
      capture?.({sections, graph, opts, main, refs});
      const code = link(opts.createModuleId(main), sections, refs);
      if (sourceMap && cache) {
        signature = mapSignature(cache,prepend,graph,opts);
        if (signature && signature === cache.mapped?.signature) {
          mapHit = true;
          return {code,map:cache.mapped.map};
        }
      }
      // Metro computes a map when a serializer returns only code. Skip
      // that work when this command only writes JavaScript.
      return sourceMap ? code : {code, map: JSON.stringify({version:3, sources:[], names:[], mappings:''})};
    };
  }
  const result = await Metro.runBuild(config, {
    entry: path.relative(config.projectRoot, path.resolve(root, entry)),
    platform, dev, minify, assets,
    sourceMap: !!sourceMap, sourceMapUrl: sourceMap && (sourceMapUrl ?? path.basename(sourceMap)),
  });
  if (signature && !mapHit && result.map && result.map.length <= 16 * 1024 * 1024) {
    cache.mapped = {signature,map:result.map};
  }
  return {code: result.code, mapHit, map: sourceMap ? result.map : undefined,
    assets: result.assets, modules: count, transformed, hits: (cache?.hits ?? 0) - before};
}

function createBundler(root) {
  const {TransformCache} = require('./cache.cjs');
  const cache = new TransformCache();
  const project = fs.realpathSync(root);
  return options => bundle({...options, root: project, cache});
}

module.exports = {link, bundle, createBundler};
