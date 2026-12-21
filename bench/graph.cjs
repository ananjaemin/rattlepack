const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createRequire} = require('node:module');
const {performance} = require('node:perf_hooks');
const {buildGraph, createGraphBuilder} = require('../graph/index.cjs');

const root = fs.realpathSync(process.argv[2]);
const entry = fs.realpathSync(path.join(root, 'index.js'));
const app = createRequire(path.join(root, 'package.json'));
const platform = 'ios';
const ms = n => +n.toFixed(3);
const median = rows => rows.slice().sort((a, b) => a - b)[1];
const source = file => /\.(?:[cm]?[jt]sx?|json)$/.test(file);

function snapshot(modules) {
  const nodes = new Set(modules.map(m => m.path));
  const edges = new Set();
  let count = 0;
  for (const m of modules) {
    for (const dep of m.dependencies) {
      count++;
      if (nodes.has(dep.path) && source(m.path) && source(dep.path)) {
        edges.add(JSON.stringify([m.path, dep.path]));
      }
    }
  }
  return {files: new Set([...nodes].filter(source)), edges, nodes: nodes.size, count};
}

// Retain parallel edges and their metadata even when endpoints coincide.
function signature(modules) {
  return JSON.stringify(modules.map(m => JSON.stringify([
    m.path, m.dependencies.map(d => JSON.stringify([
      d.request, d.path, d.mode, d.async,
    ])).sort(),
  ])).sort());
}

function overlap(a, b) {
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return {shared, onlyRattlepack: a.size - shared, onlyMetro: b.size - shared};
}

async function metroBuild() {
  const Metro = app('metro');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'graph-metro-'));
  try {
    const config = await Metro.loadConfig({cwd: root, maxWorkers: 4});
    config.resolver.useWatchman = false;
    config.fileMapCacheDirectory = temp;
    config.cacheStores = [];
    config.reporter = {update() {}};
    const original = config.serializer.experimentalSerializerHook;
    let modules;
    config.serializer.experimentalSerializerHook = (graph, delta) => {
      if (graph.dependencies.has(entry)) modules = graph.dependencies;
      original?.(graph, delta);
    };
    const start = performance.now();
    const bundle = await Metro.runBuild(config, {
      entry: 'index.js', platform, dev: false, minify: false, sourceMap: false,
    });
    const elapsed = ms(performance.now() - start);
    if (!modules?.size || !bundle.code) throw Error('Metro did not capture the entry graph');
    const data = snapshot(Array.from(modules.values(), m => ({
      path: m.path,
      dependencies: Array.from(m.dependencies.values(), d => ({path: d.absolutePath})),
    })));
    return {elapsed, data};
  } finally {
    fs.rmSync(temp, {recursive: true, force: true});
  }
}

async function main() {
  process.chdir(root);
  const pairs = [];
  let expected, graph;
  for (const first of [1, 4, 1]) {
    const pair = {first};
    for (const workers of [first, 5 - first]) {
      const start = performance.now();
      const result = await buildGraph(entry, {platform, workers});
      pair[workers === 1 ? 'serialMs' : 'parallelMs'] = ms(performance.now() - start);
      const actual = signature(result.modules);
      if (expected === undefined) {
        expected = actual;
        graph = snapshot(result.modules);
        if (!graph.files.has(entry) || graph.nodes !== result.modules.length || !graph.count)
          throw Error('Expected a nonempty graph with unique module paths');
      }
      if (actual !== expected) throw Error('Module or dependency mismatch across trials');
    }
    pairs.push(pair);
  }
  const serialMs = median(pairs.map(p => p.serialMs));
  const parallelMs = median(pairs.map(p => p.parallelMs));
  const rebuild = createGraphBuilder();
  await rebuild(entry, {platform, workers: 4});
  const repeat = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    const result = await rebuild(entry, {platform, workers: 4});
    repeat.push({ms: ms(performance.now() - start), ...result.stats});
    if (signature(result.modules) !== expected) throw Error('Rebuild diverged');
  }
  const {elapsed, data} = await metroBuild();
  console.log(JSON.stringify({
    node: process.version, host: os.cpus()[0].model, platform,
    reactNative: app('react-native/package.json').version,
    metro: app('metro/package.json').version,
    rattlepack: {
      repeat, repeatMs: median(repeat.map(r => r.ms)),
      nodes: graph.nodes, edges: graph.count, allSixGraphsMatch: true, pairs,
      serialMs, parallelMs, speedup: +(serialMs / parallelMs).toFixed(3),
    },
    metroBundle: {ms: elapsed, nodes: data.nodes, edges: data.count},
    sourceFiles: overlap(graph.files, data.files),
    sourceEdges: overlap(graph.edges, data.edges),
  }, null, 2));
}

main().catch(error => {console.error(error); process.exitCode = 1;});
