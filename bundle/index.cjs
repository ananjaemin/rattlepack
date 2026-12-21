'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {spawnSync} = require('node:child_process');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

function link(entry, {pre, post, modules}, references) {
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
  const result = spawnSync(binary, ['link'], {input, maxBuffer: input.length + 65536});
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(result.stderr.toString().trim() || 'Native linker failed');
  return result.stdout.toString('utf8');
}

async function bundle({root, entry = 'index.js', platform = 'ios', workers = 4,
                       minify = true, sourceMap, assets = false, reference = false,
                       cache}) {
  root = fs.realpathSync(root);
  const app = createRequire(path.join(root, 'package.json'));
  if (!['ios', 'android'].includes(platform)) throw Error('Expected ios or android');
  if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw Error('Expected 1–16 workers');
  const version = app('metro/package.json').version;
  if (!version.startsWith('0.88.')) throw Error('Expected Metro 0.88.x, found ' + version);
  const Metro = app('metro');
  const config = await Metro.loadConfig({cwd: root, maxWorkers: workers});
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
  let count;
  if (!reference) {
    if (config.serializer.customSerializer) throw Error('Custom Metro serializers are unsupported');
    const base = app('metro/private/DeltaBundler/Serializers/baseJSBundle').default;
    config.serializer.customSerializer = (main, prepend, graph, opts) => {
      const sections = base(main, prepend, graph, opts);
      const refs = new Map();
      for (const mod of graph.dependencies.values()) {
        const deps = [];
        for (const dep of mod.dependencies.values()) {
          if (dep.absolutePath != null) deps.push(opts.createModuleId(dep.absolutePath));
        }
        refs.set(opts.createModuleId(mod.path), deps);
      }
      count = sections.modules.length;
      const code = link(opts.createModuleId(main), sections, refs);
      // Metro computes a map when a serializer returns only code. Skip
      // that work when this command only writes JavaScript.
      return sourceMap ? code : {code, map: JSON.stringify({version:3, sources:[], names:[], mappings:''})};
    };
  }
  const result = await Metro.runBuild(config, {
    entry: path.relative(config.projectRoot, path.resolve(root, entry)),
    platform, dev: false, minify, assets,
    sourceMap: !!sourceMap, sourceMapUrl: sourceMap && path.basename(sourceMap),
  });
  return {code: result.code, map: sourceMap ? result.map : undefined,
    assets: result.assets, modules: count, hits: (cache?.hits ?? 0) - before};
}

function createBundler(root) {
  const {TransformCache} = require('./cache.cjs');
  const cache = new TransformCache();
  const project = fs.realpathSync(root);
  return options => bundle({...options, root: project, cache});
}

module.exports = {link, bundle, createBundler};
