'use strict';
const fs = require('node:fs');
const { createInterface } = require('node:readline');
const { spawn } = require('node:child_process');
const { metroDependency, orderedModules, swcHelper } = require('../standalone/index.cjs');
const { link } = require('./link.cjs');
const { extensions } = require('../graph/index.cjs');
const sibling = /^\.\/[\w.-]+\.[cm]?[jt]sx?$/;
const binary = require('node:path').resolve(__dirname, '../.darwin/rattlepack');

// Only one batch is in flight per serialized watch session. A resolver
// failure invalidates the entire batch and falls back to full discovery.
function createResolver(session = {}) {
  let child, lines, closed;
  function start() {
    if (!child) {
      child = spawn(binary, ['watch-stream', ...extensions(session.sourceExts, session.options?.expo)], {
        stdio: ['pipe', 'pipe', 'inherit'],
      });
      const proc = child;
      closed = new Promise((done) => proc.once('close', done));
      proc.on('error', () => proc.stdout.destroy());
      proc.stdin.on('error', () => proc.kill());
      lines = createInterface({ input: proc.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
    }
  }
  async function resolve(rows, continuation = false, receive) {
    start();
    // Only layers in the same expansion share the Rattle filesystem snapshot.
    child.stdin.write((continuation ? '' : '\n') + rows.join('\n') + '\n');
    const paths = [];
    for (let i = 0; i < rows.length; i++) {
      const line = await lines.next();
      if (line.done) return null;
      receive?.(line.value, i);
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
  return { start, resolve, close };
}

// Resolve only changed importers and their new descendants. Special modules
// and optional misses use the normal discovery pipeline.
async function expand(
  found,
  outputs,
  platform,
  resolve,
  transform,
  submit,
  route = (from, request) => [{ from, request }],
) {
  let batch = outputs;
  const targets = new Map();
  let continuation = false;
  const siblings = new Map();
  while (batch.size) {
    const rows = [],
      edges = [];
    for (const [file, output] of batch) {
      const dependencies = output.dependencies.map((edge) => ({ ...edge }));
      const previous = found.get(file)?.dependencies;
      found.set(file, { path: file, output, dependencies });
      for (const edge of dependencies) {
        if (edge.context) return false;
        if (!edge.request || /[\0\r\n\t]/.test(file + edge.request)) return false;
        // A complete file batch excludes changes to resolver inputs.
        const known = previous?.find((old) => old.request === edge.request && old.mode === edge.mode);
        if (known) {
          edge.path = known.path;
          continue;
        }
        // Rattle resolves from the parent directory. Import and require
        // may select different package exports even within one directory.
        const key = file.slice(0, file.lastIndexOf('/')) + '\t' + edge.mode + '\t' + edge.request;
        let group = targets.get(key);
        if (!group) {
          // When the first place has no answer, full discovery asks the others.
          const [place] = route(file, edge.request);
          if (!place) return false;
          group = { edges: [], request: place.request };
          targets.set(key, group);
          rows.push([place.from, place.request, platform, edge.mode].join('\t'));
          edges.push(group);
        }
        if (group.path) edge.path = group.path;
        else group.edges.push(edge);
      }
    }
    if (!edges.length) break;
    const pending = new Set();
    const files = [];
    const ready = [];
    let valid = true;
    // Only follow exact regular-file edges in directories authorized by
    // Rattle. Queue newly discovered work as soon as any worker finishes.
    const enqueue = (file, regular) => {
      if (found.has(file) || pending.has(file) || !valid) return;
      if (
        !/\.[cm]?[jt]sx?$/.test(file) ||
        metroDependency.test(file) ||
        file.includes('/react-native-worklets/.worklets/') ||
        (!regular && !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile())
      ) {
        valid = false;
        return;
      }
      pending.add(file);
      files.push(file);
      if (files.length === 8 && submit) flush();
    };
    const flush = () => {
      const task = submit(files.splice(0)).then((results) => {
        for (const [file, output] of results) {
          const dir = file.slice(0, file.lastIndexOf('/'));
          const names = siblings.get(dir);
          if (!names) continue;
          for (const { request } of output.dependencies) {
            if (sibling.test(request) && names.has(request.slice(2)))
              enqueue(dir + '/' + request.slice(2), true);
          }
        }
        return results;
      });
      task.catch(() => {});
      ready.push(task);
    };
    const receive = (path, i, regular = false) => {
      if (!valid) return;
      const group = edges[i];
      const file = path || swcHelper(group.request);
      if (!file) {
        valid = false;
        return;
      }
      group.path = file;
      for (const edge of group.edges) edge.path = file;
      enqueue(file, regular);
    };
    try {
      const requests = [],
        indices = [];
      for (let i = 0; i < rows.length; i++) {
        const [origin, request] = rows[i].split('\t');
        if (sibling.test(request)) {
          const dir = origin.slice(0, origin.lastIndexOf('/'));
          if (rows.length >= 12 && !siblings.has(dir)) {
            const policy = await resolve(['siblings-v1\t' + dir], continuation);
            continuation = true;
            let names = null;
            if (policy?.[0] === '1') {
              names = new Set(
                fs
                  .readdirSync(dir, { withFileTypes: true })
                  .filter((e) => e.isFile())
                  .map((e) => e.name),
              );
            }
            siblings.set(dir, names);
          }
          const name = request.slice(2);
          if (siblings.get(dir)?.has(name)) {
            receive(dir + '/' + name, i, true);
            continue;
          }
        }
        requests.push(rows[i]);
        indices.push(i);
      }
      const paths =
        !requests.length || (await resolve(requests, continuation, (path, i) => receive(path, indices[i])));
      if (!paths || !valid) {
        // Drain work already issued before falling back to full discovery.
        valid = false;
        await Promise.allSettled(ready);
        return false;
      }
      continuation = true;
      if (ready.length) {
        batch = new Map();
        for (let i = 0; i < ready.length || files.length; ) {
          if (files.length) flush();
          const end = ready.length;
          const groups = await Promise.all(ready.slice(i, end));
          for (const group of groups) for (const [file, output] of group) batch.set(file, output);
          i = end;
        }
        if (!valid) return false;
      } else batch = await transform(files);
    } catch (error) {
      valid = false;
      await Promise.allSettled(ready);
      throw error;
    }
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
