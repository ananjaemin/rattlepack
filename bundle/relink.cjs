'use strict';
const fs = require('node:fs');
const { createInterface } = require('node:readline');
const { spawn } = require('node:child_process');
const { metroDependency, orderedModules } = require('../standalone/index.cjs');
const { link } = require('./link.cjs');
const binary = require('node:path').resolve(__dirname, '../.darwin/rattlepack');

// Only one batch is in flight per serialized watch session. A resolver
// failure invalidates the entire batch and falls back to full discovery.
function createResolver() {
  let child, lines, closed;
  async function resolve(rows) {
    if (!child) {
      child = spawn(binary, ['watch-stream'], { stdio: ['pipe', 'pipe', 'inherit'] });
      const proc = child;
      closed = new Promise((done) => proc.once('close', done));
      proc.on('error', () => proc.stdout.destroy());
      proc.stdin.on('error', () => proc.kill());
      lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    }
    child.stdin.write(rows.join('\n') + '\n\n');
    const paths = [];
    for (let i = 0; i < rows.length; i++) {
      const line = await lines.next();
      if (line.done) return null;
      paths.push(line.value);
    }
    return paths;
  }
  async function close() {
    if (!child) return;
    child.stdin.end();
    await closed;
    child = lines = closed = null;
  }
  return { resolve, close };
}

// Resolve only changed importers and their new descendants. Special modules
// and optional misses use the normal discovery pipeline.
async function expand(found, outputs, platform, resolve, transform) {
  let batch = outputs;
  while (batch.size) {
    const rows = [],
      edges = [];
    for (const [file, output] of batch) {
      const dependencies = output.dependencies.map((edge) => ({ ...edge }));
      const previous = found.get(file)?.dependencies;
      found.set(file, { path: file, output, dependencies });
      for (const edge of dependencies) {
        if (!edge.request || /[\0\r\n\t]/.test(file + edge.request)) return false;
        // A complete file batch excludes changes to resolver inputs.
        const known = previous?.find((old) => old.request === edge.request && old.mode === edge.mode);
        if (known) {
          edge.path = known.path;
          continue;
        }
        rows.push([file, edge.request, platform, edge.mode].join('\t'));
        edges.push(edge);
      }
    }
    if (!edges.length) break;
    const paths = await resolve(rows);
    if (!paths) return false;
    const pending = new Set();
    for (const [i, edge] of edges.entries()) {
      const file = paths[i];
      if (!file) return false;
      edge.path = file;
      if (found.has(file) || pending.has(file)) continue;
      if (
        !/\.[cm]?[jt]sx?$/.test(file) ||
        metroDependency.test(file) ||
        file.includes('/react-native-worklets/.worklets/') ||
        !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()
      )
        return false;
      pending.add(file);
    }
    batch = await transform([...pending]);
  }
  return true;
}
// The native linker treats factory bodies as opaque bytes. Send IDs as
// placeholders to validate references and order without round-tripping
// the entire app over stdin/stdout on each watch edit.
function linkWatch(entry, { pre, modules, post }, refs) {
  const plan = modules.map(([id]) => [id, String(id)]);
  const order = link(entry, { pre: '', modules: plan, post: '' }, refs).split('\n');
  if (order.length !== modules.length || order.some((id, i) => id !== plan[i][1]))
    throw Error('Unexpected watch module order');
  return Buffer.from([pre, ...modules.map(([, code]) => code), post].join('\n'));
}
// Production watch sessions already own the native linker's checked prelude,
// bootstrap calls and factory bodies. Preserve canonical BFS numbering even
// when an inserted dependency shifts every subsequent module ID.
function reindex(current, found, inputs, worklets, bodies) {
  const { main, roots, buffer, offsets: old } = current;
  const { ids, ordered } = orderedModules(found, [main, ...roots], worklets);
  if (worklets) ordered.sort((a, b) => ids.get(a.path) - ids.get(b.path));
  const slots = new Map(),
    refs = new Map(),
    assets = [];
  const offsets = new Uint32Array(ordered.length + 1);
  const suffixes = [];
  let size = old[0];
  for (let i = 0; i < ordered.length; i++) {
    const mod = ordered[i];
    const id = ids.get(mod.path);
    if (!Number.isSafeInteger(id) || slots.has(id)) throw Error('Invalid or duplicate module ID');
    slots.set(id, i);
    const targets = mod.dependencies.map((edge) => {
      const target = ids.get(edge.path);
      if (target === undefined) throw Error('Missing watch dependency: ' + edge.path);
      return target;
    });
    refs.set(id, targets);
    if (mod.output.asset) assets.push(mod.output.asset);
    let body = bodies.get(mod.output);
    if (!body) {
      body = Buffer.from('\n' + mod.output.code.slice(0, -2) + ',');
      bodies.set(mod.output, body);
    }
    const suffix = id + ',' + JSON.stringify(targets) + ');';
    suffixes.push(suffix);
    offsets[i] = size;
    size += body.length + suffix.length;
  }
  offsets[ordered.length] = size;
  // The entry and bootstrap modules are always assigned before discovery.
  const post = old[current.modules];
  const code = Buffer.allocUnsafe(size + buffer.length - post);
  buffer.copy(code, 0, 0, old[0]);
  for (let i = 0; i < ordered.length; i++) {
    const body = bodies.get(ordered[i].output);
    body.copy(code, offsets[i]);
    code.write(suffixes[i], offsets[i] + body.length, 'ascii');
  }
  buffer.copy(code, size, post);
  for (const file of found.keys()) if (!ids.has(file)) found.delete(file);
  return {
    main,
    roots,
    slots,
    refs,
    assets,
    found,
    inputs,
    offsets,
    buffer: code,
    id: (file) => ids.get(file),
    modules: ordered.length,
  };
}
module.exports = { expand, linkWatch, reindex, createResolver };
