'use strict';
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const digest = (source) => createHash('sha256').update(source).digest('hex');
const maxAlternateModules = 2048;
const { Worker } = require('node:worker_threads');
const { expand, linkWatch, reindex, createResolver } = require('./relink.cjs');
const { bundle } = require('./index.cjs');
const { TransformCache } = require('./cache.cjs');
const { indexedMap } = require('./sources.cjs');
const { named } = require('../graph/index.cjs');

// Kept once per module, and copied into every map.
function bytes(output) {
  if (output.section) output.section = Buffer.from(output.section);
  return output;
}

// Only a serialized watch session with a complete batch of changed paths can
// skip discovery. The disk snapshot always remains the last fully linked build.
function incremental(options, { reuseOutput = false } = {}) {
  const cache = new TransformCache();
  // Match the transform cache's source identity without retaining source strings.
  const hashes = new WeakMap();
  const bodies = new WeakMap();
  // A build adds its options, its route and its source extensions.
  const session = { pool: [] };
  const resolver = createResolver(session);
  const workerStopped = Symbol('worker stopped');
  cache.watch = session;
  let layout,
    previous,
    closed = false;

  async function reset() {
    previous = null;
    layout = null;
    const workers = session.pool.splice(0);
    await Promise.all([resolver.close(), ...workers.map((w) => w.terminate())]);
  }

  // The section of each module is kept, so only their lines are counted again.
  function mapped({ line, files, found }) {
    if (!options.sourceMap) return undefined;
    return indexedMap(
      session.options.root,
      line,
      files.map((file) => found.get(file)),
    );
  }

  async function full() {
    await reset();
    let capture;
    const result = await bundle({
      ...options,
      cache,
      capture: (data) => {
        options.capture?.(data);
        capture = data;
      },
    });
    const state = cache.transforms;
    if (closed || !state?.stable || !state.snapshot || process.env.RATTLEPACK_VERIFY_CONTENT === '1') {
      await reset();
      return result;
    }
    for (const { output, id } of state.entries.values()) if (output) hashes.set(output, id);
    for (const worker of session.pool) observe(worker);
    ensureWorkers(1);
    // Start the native process with the watch pool. No future dependency
    // paths, sources or transforms are known until the next edit.
    resolver.start();
    await install(result, capture, new Map(state.snapshot.found), new Set(state.inputs));
    return result;
  }

  async function install(result, capture, found, inputs) {
    const { sections, graph, opts, refs, main, roots } = capture;
    const slots = new Map();
    // Offset zero belongs to the prelude. Each module includes its leading
    // newline. Only accept a layout that matches the native linker's bytes.
    const assembled = Buffer.isBuffer(result.code);
    const initial = assembled ? result.code : Buffer.from(result.code);
    const offsets = new Uint32Array(sections.modules.length + 1);
    let offset = Buffer.byteLength(sections.pre);
    for (const [slot, [id, code]] of sections.modules.entries()) {
      slots.set(id, slot);
      offsets[slot] = offset;
      if (assembled) {
        offset += 1 + Buffer.byteLength(code);
        continue;
      }
      const chunk = Buffer.from('\n' + code);
      if (!initial.subarray(offset, offset + chunk.length).equals(chunk)) {
        await reset();
        return result;
      }
      offset += chunk.length;
    }
    offsets[sections.modules.length] = offset;
    layout = {
      slots,
      offsets,
      line: sections.pre.split('\n').length,
      files: [...graph.dependencies.keys()],
      buffer: initial,
      refs,
      id: opts.createModuleId,
      found,
      inputs,
      main,
      roots,
      modules: result.modules,
      assets: result.assets,
    };
  }

  async function relink(current, outputs, start) {
    const found = new Map(current.found);
    const inputs = new Set(current.inputs);
    // Schedule small groups as native resolution streams in. A worker owns
    // one request at a time. The order of results follows the input groups.
    const available = [];
    const waiting = [];
    let lanes = 0;
    const readers = [];
    let reading = 0;
    const submit = async (files) => {
      if (reading >= 8) await new Promise((release) => readers.push(release));
      else reading++;
      let sources;
      try {
        sources = await Promise.all(files.map((file) => fs.promises.readFile(file, 'utf8')));
      } finally {
        if (readers.length) readers.shift()();
        else reading--;
      }
      let worker = available.pop();
      if (!worker && lanes < (options.workers ?? 4)) {
        ensureWorkers(++lanes);
        worker = session.pool[lanes - 1];
      }
      if (!worker) worker = await new Promise((release) => waiting.push(release));
      try {
        const data = await transform(files[0], sources, worker, false, files);
        return data.results.map(({ path, id, output }) => {
          hashes.set(output, id);
          return [path, bytes(output)];
        });
      } finally {
        if (waiting.length) waiting.shift()(worker);
        else available.push(worker);
      }
    };
    const ok = await expand(
      found,
      outputs,
      session.options.platform,
      resolver.resolve,
      async (files) => {
        const count = Math.min(files.length, options.workers ?? 4);
        ensureWorkers(count);
        const results = new Array(files.length);
        let next = 0;
        // Each worker owns one in-flight transform. Collect its accumulated
        // Babel inputs on its last request, once per discovery layer.
        await Promise.all(
          session.pool.slice(0, count).map(async (worker) => {
            let index = next++;
            while (index < files.length) {
              const file = files[index];
              const last = next >= files.length;
              const data = await transform(file, fs.readFileSync(file, 'utf8'), worker, last);
              results[index] = [file, data.output];
              for (const input of data.inputs ?? []) inputs.add(input);
              if (last) break;
              index = next++;
              if (index >= files.length && session.options.babel) {
                const report = await transform(null, undefined, worker);
                for (const input of report.inputs) inputs.add(input);
              }
            }
          }),
        );
        return new Map(results);
      },
      session.options.babel ? null : submit,
      session.route,
    );
    if (!ok || [...outputs.keys()].some((file) => inputs.has(file))) return full();
    const transformed = performance.now();
    let result;
    if (!session.options.dev && (!options.capture || options.restoreGraph)) {
      layout = reindex(current, found, inputs, session.options.worklets, bodies);
      options.restoreGraph?.({ dependencies: found });
      result = { code: layout.buffer, map: mapped(layout), modules: layout.modules, assets: layout.assets };
    } else {
      let capture;
      result = require('../standalone/index.cjs').assemble(found, current.main, current.roots, {
        ...session.options,
        sourceMap: options.sourceMap,
        sourceMapUrl: options.sourceMapUrl,
        linker: linkWatch,
        capture(data) {
          capture = data;
        },
      });
      // Assembly traverses from the original roots, assigning fresh deterministic
      // IDs. Drop unreachable nodes so re-import reads the latest on-disk source.
      for (const file of found.keys()) if (!capture.graph.dependencies.has(file)) found.delete(file);
      if (options.restoreGraph) options.restoreGraph(capture.graph);
      else options.capture?.(capture);
      await install(result, capture, found, inputs);
    }
    // Keep one alternate checked layout. Only a complete batch on the
    // same importer can switch back without discovering the graph again.
    previous = null;
    if (layout && outputs.size === 1 && (!options.capture || options.restoreGraph)) {
      const detached = [];
      for (const file of current.found.keys()) {
        if (!found.has(file)) detached.push(file);
        if (detached.length > maxAlternateModules) break;
      }
      if (detached.length <= maxAlternateModules && detached.every((file) => /\.[cm]?[jt]sx?$/.test(file))) {
        const attached = [...found.keys()].filter((file) => !current.found.has(file));
        if (attached.length <= maxAlternateModules)
          previous = { importer: outputs.keys().next().value, layout: current, detached, attached };
      }
    }
    const count = [...found.keys()].filter((file) => outputs.has(file) || !current.found.has(file)).length;
    return {
      ...result,
      engine: 'standalone',
      transformed: count,
      hits: result.modules - count,
      timings: {
        incremental: true,
        relink: true,
        graphAndTransforms: +(transformed - start).toFixed(2),
        linkAndMap: +(performance.now() - transformed).toFixed(2),
        total: +(performance.now() - start).toFixed(2),
      },
    };
  }

  function observe(worker) {
    const invalidate = () => {
      if (session.pool.includes(worker)) layout = null;
    };
    worker.on('error', invalidate);
    worker.on('exit', invalidate);
  }

  function ensureWorkers(count) {
    while (session.pool.length < count) {
      const worker = new Worker(require.resolve('../standalone/worker.cjs'), { workerData: session.options });
      observe(worker);
      session.pool.push(worker);
    }
  }

  function transform(file, source, w = session.pool[0], incremental = true, files) {
    if (w.threadId === -1) return Promise.reject(workerStopped);
    return new Promise((resolve, reject) => {
      function finish() {
        w.off('message', message);
        w.off('error', fail);
        w.off('exit', exit);
      }
      function fail(error) {
        finish();
        reject(error);
      }
      function exit() {
        fail(workerStopped);
      }
      function message(data) {
        finish();
        if (data.error) reject(Error(named(data.path ?? file, data.error)));
        else {
          if (data.output) hashes.set(bytes(data.output), digest(source));
          resolve(data);
        }
      }
      w.once('message', message);
      w.once('error', fail);
      w.once('exit', exit);
      w.postMessage({ path: file, source, incremental, files });
    });
  }

  function matches(mod, output) {
    const deps = mod.dependencies;
    return (
      deps.length === output.dependencies.length &&
      deps.every(({ request, key, mode }, i) => {
        const next = output.dependencies[i];
        return request === next.request && mode === next.mode && key === next.key;
      })
    );
  }

  async function restore(current, outputs) {
    if (!previous) return false;
    const { importer, layout: target, detached, attached } = previous;
    if (!matches(target.found.get(importer), outputs.get(importer))) return false;
    // A pruned file may have changed while it was outside the active graph.
    // Reuse only exact source hits. Rediscover large changed subtrees in
    // parallel instead of serially dispatching hundreds of worker requests.
    const fresh = new Map();
    for (const file of detached) {
      const mod = target.found.get(file);
      if (
        current.inputs.has(file) ||
        mod.dependencies.some((edge) => edge.path.startsWith('\0')) ||
        !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
        fs.realpathSync.native(file) !== file
      )
        return false;
      const source = fs.readFileSync(file, 'utf8');
      if (hashes.get(mod.output) === digest(source)) continue;
      if (detached.length > 64) return false;
      const { output, inputs } = await transform(file, source);
      for (const input of inputs ?? []) current.inputs.add(input);
      if (!matches(mod, output)) return false;
      fresh.set(file, output);
    }
    if (current.inputs.has(importer)) return false;
    for (const [file, output] of fresh) outputs.set(file, output);
    target.inputs = current.inputs;
    options.restoreGraph?.({ dependencies: target.found });
    previous = { importer, layout: current, detached: attached, attached: detached };
    layout = target;
    return true;
  }

  async function update(files) {
    const start = performance.now();
    let current = layout;
    if (!current || !files?.size) return full();
    for (const file of files) {
      const mod = current.found.get(file);
      if (
        !mod ||
        !/\.[cm]?[jt]sx?$/.test(file) ||
        current.inputs.has(file) ||
        mod.dependencies.some((edge) => edge.path.startsWith('\0')) ||
        !fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() ||
        fs.realpathSync.native(file) !== file
      )
        return full();
    }
    if (previous && (files.size !== 1 || !files.has(previous.importer))) previous = null;
    const outputs = new Map();
    let changed = false;
    // A stylesheet also depends on the class names in every other file.
    const sheets = [...current.found]
      .filter(([, mod]) => mod.output.styles)
      .map(async ([file, mod]) => {
        const { output } = await session.styles.compile(file);
        return output.code !== mod.output.code && [file, output];
      });
    for (const sheet of sheets) sheet.catch(() => {});
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      const alternate = previous?.layout.found.get(file)?.output;
      if (alternate && hashes.get(alternate) === digest(source)) {
        outputs.set(file, alternate);
        changed = true;
        continue;
      }
      const { output, inputs } = await transform(file, source);
      for (const input of inputs ?? []) current.inputs.add(input);
      if (current.inputs.has(file)) return full();
      outputs.set(file, output);
      if (!matches(current.found.get(file), output)) changed = true;
    }
    for (const sheet of (await Promise.all(sheets)).filter(Boolean)) {
      outputs.set(...sheet);
      previous = null;
    }
    if (changed) {
      if (!(await restore(current, outputs))) return relink(current, outputs, start);
      current = layout;
    }
    // Returning to an identical graph needs no byte patch at all.
    if (changed) {
      for (const [file, output] of outputs) {
        if (current.found.get(file).output === output) outputs.delete(file);
      }
    }
    const edits = [];
    for (const [file, output] of outputs) {
      const id = current.id(file);
      const slot = current.slots.get(id);
      const chunk = Buffer.from(
        '\n' + output.code.slice(0, -2) + ',' + id + ',' + JSON.stringify(current.refs.get(id)) + ');',
      );
      edits.push({ slot, chunk });
    }

    // Snapshot nodes are also owned by the disk cache. Never mutate them.
    for (const [file, output] of outputs) current.found.set(file, { ...current.found.get(file), output });
    const transformed = performance.now();
    // CLI writes finish synchronously before the next batch. Library callers
    // keep their own immutable output, even when a later edit has equal size.
    const { offsets } = current;
    const sorted = edits.sort((a, b) => a.slot - b.slot);
    const resized = sorted.some(({ slot, chunk }) => chunk.length !== offsets[slot + 1] - offsets[slot]);
    let plan;
    if (resized) {
      // Only send byte ranges. The native planner advances a checked cursor
      // for each unchanged gap, replacement and the unchanged trailer.
      const row = ['patch-v1', current.buffer.length];
      for (const { slot, chunk } of sorted) row.push(offsets[slot], offsets[slot + 1], chunk.length);
      const response = await resolver.resolve([row.join('\t')]);
      plan = response && JSON.parse(response[0]);
      if (!Array.isArray(plan) || plan.length !== sorted.length + 1) return full();
    }
    const bytes = resized ? plan[sorted.length] : current.buffer.length;
    const inPlace = !sorted.length || (reuseOutput && !resized);
    const code = inPlace ? current.buffer : Buffer.allocUnsafe(bytes);
    let cursor = 0,
      shift = 0,
      adjusted = 0;
    for (const [index, { slot, chunk }] of sorted.entries()) {
      const start = offsets[slot],
        end = offsets[slot + 1];
      if (!inPlace) current.buffer.copy(code, cursor + shift, cursor, start);
      chunk.copy(code, resized ? plan[index] : start);
      if (shift) for (let i = adjusted; i <= slot; i++) offsets[i] += shift;
      adjusted = slot + 1;
      shift += chunk.length - (end - start);
      cursor = end;
    }
    if (!inPlace) current.buffer.copy(code, cursor + shift, cursor);
    if (shift) for (let i = adjusted; i < offsets.length; i++) offsets[i] += shift;
    current.buffer = code;
    return {
      code,
      map: mapped(current),
      engine: 'standalone',
      modules: current.modules,
      assets: current.assets,
      transformed: outputs.size,
      hits: current.modules - outputs.size,
      timings: {
        incremental: true,
        ...(changed ? { relink: true, layoutHit: true } : {}),
        graphAndTransforms: +(transformed - start).toFixed(2),
        linkAndMap: +(performance.now() - transformed).toFixed(2),
        total: +(performance.now() - start).toFixed(2),
      },
    };
  }
  // Each worker has a single message channel. Drain accepted requests before
  // terminating it, including when SIGTERM arrives during an edit.
  let tail = Promise.resolve();
  async function run(files) {
    try {
      return await update(files);
    } catch (error) {
      await reset();
      if (error === workerStopped) return full();
      throw error;
    }
  }
  return {
    build(files) {
      if (closed) return Promise.reject(Error('Watch session closed'));
      const result = tail.then(() => run(files));
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
    close() {
      if (!closed) {
        closed = true;
        tail = tail.then(reset);
      }
      return tail;
    },
  };
}
module.exports = { incremental };
