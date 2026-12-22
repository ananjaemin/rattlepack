'use strict';

const fs = require('node:fs');
const {randomInt} = require('node:crypto');

// Revisions are opaque. A process-wide counter avoids collisions on session
// switches; a random starting point separates daemon restarts.
let nextRevision = randomInt(1, 2 ** 48 - 1);
const path = require('node:path');
const {Worker} = require('node:worker_threads');
const {buildGraph} = require('./index.cjs');

// Poll the actual lookup inputs, including failed directory probes. A native
// watcher alone can deliver a rename after the next build request arrives.
function stamp(file) {
  if (file.startsWith('\0')) return undefined; // Virtual modules never change.
  const s = fs.statSync(file, {throwIfNoEntry: false});
  return s && [s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
}

function snapshot(graph, observed, cache, explicit) {
  const ids = new Map(graph.modules.map((m, i) => [m.path, i]));
  const incoming = graph.modules.map(() => []);
  graph.modules.forEach((m, i) => {
    for (const edge of m.dependencies) incoming[ids.get(edge.path)].push(i);
  });
  const stamps = new Map();
  if (!explicit) for (const file of [...observed, ...ids.keys()]) {
    if (!stamps.has(file)) stamps.set(file, stamp(file));
  }
  return {graph, observed, cache, ids, incoming, stamps};
}

function affected(state, changed) {
  const queue = new Set();
  for (const file of changed) if (state.ids.has(file)) queue.add(state.ids.get(file));
  for (const id of queue) for (const parent of state.incoming[id]) queue.add(parent);
  return [...queue];
}

function sameEdges(a, b) {
  return a.length === b.length && a.every((edge, i) =>
    edge.request === b[i].request && edge.mode === b[i].mode && edge.async === b[i].async);
}

function delta(previous, current, dirty, graph, baseRevision, revision) {
  const {modules, affected, stats} = graph;
  const patch = {delta: true, baseRevision, revision, affected, stats, upserts: [], removed: []};
  if (previous === current) {
    for (const file of dirty) {
      const id = current.ids.get(file);
      if (id !== undefined) patch.upserts.push(modules[id]);
    }
    return patch;
  }

  const old = previous.graph.modules;
  let remapped = old.length !== modules.length;
  for (const mod of modules) {
    const prior = old[previous.ids.get(mod.path)];
    const changed = prior !== mod && (!prior || !sameEdges(prior.dependencies, mod.dependencies) ||
      prior.dependencies.some((edge, i) => edge.path !== mod.dependencies[i].path));
    if (changed || dirty.has(mod.path)) patch.upserts.push(mod);
    if (previous.ids.get(mod.path) !== current.ids.get(mod.path)) remapped = true;
  }
  for (const file of previous.ids.keys()) {
    if (!current.ids.has(file)) patch.removed.push(file);
  }
  // The numeric IDs in traversal and SCC results refer to the new ID table.
  if (remapped) patch.modulePaths = modules.map(mod => mod.path);
  for (const key of ['order', 'cycles']) {
    if (remapped || JSON.stringify(previous.graph[key]) !== JSON.stringify(graph[key]))
      patch[key] = graph[key];
  }
  return patch;
}

function parse(worker, file) {
  return new Promise((resolve, reject) => {
    const fail = error => { cleanup(); reject(error); };
    const exit = () => fail(new Error('Parser worker exited'));
    const done = result => {
      cleanup();
      if (result.error) reject(new Error(file + ': ' + result.error));
      else resolve(result);
    };
    function cleanup() {
      worker.off('error', fail);
      worker.off('exit', exit);
      worker.off('message', done);
    }
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', exit);
    worker.postMessage({path: file, retain: true});
  });
}

function createSession(entry, {platform = 'ios', workers = 4, explicit = false} = {}) {
  entry = path.resolve(entry);
  const pool = [];
  let state, revision, closed = false;
  let tail = Promise.resolve();

  async function update(hints, since) {
    if (since !== undefined && (!Number.isSafeInteger(since) || since < 0))
      throw new Error('Invalid graph revision');
    const previous = state;
    const baseRevision = revision;
    const dirty = new Set();
    const graph = await refresh(hints, dirty);
    if (!previous || dirty.size) revision = nextRevision++;
    if (!previous || since !== baseRevision) return {...graph, revision};
    return delta(previous, state, dirty, graph, baseRevision, revision);
  }

  async function refresh(hints, dirty) {
    let structural = !state;
    for (const file of hints) {
      const absolute = path.resolve(file);
      try {
        const target = fs.realpathSync(absolute);
        // A link can switch to another already-reachable module. The target
        // alone then looks like an ordinary edit, but importers must reroute.
        if (target !== absolute && (state?.ids.has(absolute) ||
            fs.lstatSync(absolute).isSymbolicLink())) structural = true;
        dirty.add(target);
      } catch { dirty.add(absolute); }
    }
    const touched = new Map();
    if (state) {
      for (const [file, old] of state.stamps) {
        const current = stamp(file);
        if (current !== old) {
          touched.set(file, current);
          if (file === entry && current && !state.ids.has(file) &&
              fs.realpathSync(entry) === state.graph.modules[0].path) continue;
          dirty.add(file);
          if (current && state.ids.has(file) && fs.realpathSync(file) !== file) structural = true;
          if (!current) structural = true;
        }
      }
      for (const file of dirty) {
        if ((explicit && !fs.existsSync(file)) || !state.ids.has(file) || path.basename(file) === 'package.json') structural = true;
      }
    }

    if (state && !dirty.size) {
      return {...state.graph, affected: [],
        stats: {parsed: 0, reused: state.cache.size, strategy: 'unchanged'}};
    }
    // Stage only changed records until every parser succeeds. Most edits
    // keep the same edges and never need a copy of the full cache or probes.
    const staged = new Map();
    const retained = new Map();
    let parsed = 0;
    if (!structural) {
      const work = [...dirty].filter(file => state.cache.has(file));
      const changes = new Set();
      const tasks = Array.from({length: Math.min(work.length, workers)}, async () => {
        const worker = pool.pop() ?? new Worker(require.resolve('./worker.cjs'));
        try {
          while (work.length) {
            const file = work.pop();
            const next = await parse(worker, file);
            if (!sameEdges(next.dependencies, state.cache.get(file).dependencies)) changes.add(file);
            staged.set(file, next);
            parsed++;
          }
          pool.push(worker);
        } catch (error) {
          await worker.terminate();
          throw error;
        }
      });
      const failure = (await Promise.allSettled(tasks)).find(r => r.status === 'rejected');
      if (failure) throw failure.reason;
      if (!changes.size) {
        for (const [file, value] of touched) state.stamps.set(file, value);
        for (const [file, value] of staged) state.cache.set(file, value);
        return {...state.graph, affected: affected(state, dirty),
          stats: {parsed, reused: state.cache.size - parsed, strategy: dirty.size ? 'content' : 'unchanged'}};
      }
      for (const mod of state.graph.modules) {
        if (!changes.has(mod.path)) retained.set(mod.path, mod);
      }
    }

    // Stage the new snapshot separately. A parsing or resolution failure
    // leaves the last committed reverse index and file stamps intact.
    const cache = new Map(state?.cache);
    for (const [file, value] of staged) cache.set(file, value);
    const observed = new Set(structural ? [entry] : state.observed);
    const graph = await buildGraph(entry, {workers, platform, changed: [...dirty]}, cache,
      {pool, observed, retained});
    graph.stats.parsed += parsed;
    graph.stats.reused = Math.max(0, cache.size - graph.stats.parsed);
    graph.stats.strategy = !state ? 'cold' : structural ? 'resolve' : 'edges';
    const next = snapshot(graph, observed, cache, explicit);
    if (state && structural) {
      if (state.graph.modules[0].path !== graph.modules[0].path) dirty.add(graph.modules[0].path);
      // A package redirect or a deleted higher-priority file can reroute
      // an unchanged importer. Include that importer and its reverse closure.
      for (const mod of graph.modules) {
        const old = state.graph.modules[state.ids.get(mod.path)];
        if (old && (mod.dependencies.length !== old.dependencies.length ||
          mod.dependencies.some((edge, i) => edge.path !== old.dependencies[i].path))) {
          dirty.add(mod.path);
        }
      }
      graph.affected = affected(next, dirty);
    }
    state = next;
    return graph;
  }

  return {
    build(hints = [], since) {
      if (closed) return Promise.reject(new Error('Graph session closed'));
      const next = tail.then(() => update(hints, since));
      tail = next.catch(() => {});
      return next;
    },
    async close() {
      closed = true;
      await tail;
      await Promise.all(pool.splice(0).map(worker => worker.terminate()));
    },
  };
}

module.exports = {createSession};
