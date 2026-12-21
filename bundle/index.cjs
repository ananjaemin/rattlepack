'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {spawnSync} = require('node:child_process');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

function link(entry, {pre, post, modules}, references, cache) {
  const header = [[entry, Buffer.byteLength(pre), Buffer.byteLength(post)].join(' ')];
  const parts = [pre];
  for (const [id, code] of modules) {
    if (!Number.isSafeInteger(id) || id < 0) throw Error('Expected numeric Metro module IDs');
    const deps = references.get(id);
    if (!deps) throw Error('Unknown Metro module ' + id);
    header.push([id, Buffer.byteLength(code), ...deps].join(' '));
    parts.push(code);
  }
  parts.push(post);
  const input = Buffer.from(header.join('\n') + '\n\n' + parts.join(''));
  if (cache?.linked?.input.equals(input)) return cache.linked.code;
  const result = spawnSync(binary, ['link'], {input, maxBuffer: input.length + 65536});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr.toString().trim() || 'Native linker failed');
  const code = result.stdout.toString('utf8');
  if (cache) cache.linked = input.length <= 16 * 1024 * 1024 ? {input,code} : undefined;
  return code;
}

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
                       cache, engine = 'metro', dev = false, capture}) {
  root = fs.realpathSync(root);
  const app = createRequire(path.join(root, 'package.json'));
  if (!['ios', 'android'].includes(platform)) throw Error('Expected ios or android');
  if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw Error('Expected 1–16 workers');
  const version = app('metro/package.json').version;
  if (!version.startsWith('0.88.')) throw Error('Expected Metro 0.88.x, found ' + version);
  const Metro = app('metro');
  const config = await Metro.loadConfig({cwd: root, maxWorkers: workers});
  if (!['metro','rattle'].includes(engine)) throw Error('Expected metro or rattle engine');
  if (engine === 'rattle') {
    if (config.transformer.globalPrefix || config.serializer.unstable_inlineDependencyMap)
      throw Error('Rattle transforms require standard Metro module IDs and prefix');
    config.transformer.rattleFallback = app.resolve(config.transformerPath);
    config.transformerPath = require.resolve('../transform/worker.cjs');
  }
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
    const base = app('metro/private/DeltaBundler/Serializers/baseJSBundle').default;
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
      const code = link(opts.createModuleId(main), sections, refs, cache);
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
