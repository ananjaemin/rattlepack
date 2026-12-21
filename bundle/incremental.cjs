'use strict';
const fs = require('node:fs');
const { Worker } = require('node:worker_threads');
const { bundle } = require('./index.cjs');
const { TransformCache } = require('./cache.cjs');

// Only a serialized watch session with a complete batch of changed paths can
// skip discovery. The disk snapshot always remains the last fully linked build.
function incremental(options, { reuseOutput = false } = {}) {
  const cache = new TransformCache();
  const session = { pool: [] };
  cache.watch = session;
  let worker,
    layout,
    closed = false;

  async function reset() {
    layout = null;
    const workers = session.pool.splice(0);
    if (worker) workers.push(worker);
    worker = null;
    await Promise.all(workers.map((w) => w.terminate()));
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
    worker =
      session.pool.pop() ??
      new Worker(require.resolve('../standalone/worker.cjs'), { workerData: session.options });
    worker.on('error', () => {
      layout = null;
    });
    worker.on('exit', () => {
      layout = null;
    });
    const { sections, opts, refs } = capture;
    const slots = new Map();
    // Offset zero belongs to the prelude. Each module includes its leading
    // newline. Only accept a layout that matches the native linker's bytes.
    const initial = Buffer.from(result.code);
    const offsets = new Uint32Array(sections.modules.length + 1);
    let offset = Buffer.byteLength(sections.pre);
    for (const [slot, [id, code]] of sections.modules.entries()) {
      slots.set(id, slot);
      offsets[slot] = offset;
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
      buffer: initial,
      refs,
      id: opts.createModuleId,
      found: state.snapshot.found,
      inputs: new Set(state.inputs),

      modules: result.modules,
      assets: result.assets,
    };
    await Promise.all(session.pool.splice(0).map((w) => w.terminate()));
    return result;
  }

  function transform(file, source) {
    const w = worker;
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
        fail(Error('Incremental transform worker exited'));
      }
      function message(data) {
        finish();
        if (data.error) reject(Error(file + ': ' + data.error));
        else resolve(data);
      }
      w.once('message', message);
      w.once('error', fail);
      w.once('exit', exit);
      w.postMessage({ path: file, source, incremental: true });
    });
  }

  async function update(files) {
    const start = performance.now();
    const current = layout;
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
    const edits = [];
    for (const file of files) {
      const { output, inputs } = await transform(file, fs.readFileSync(file, 'utf8'));
      for (const input of inputs ?? []) current.inputs.add(input);
      if (current.inputs.has(file)) return full();
      const deps = current.found.get(file).dependencies;
      if (
        deps.length !== output.dependencies.length ||
        deps.some(({ request, key, mode }, i) => {
          const next = output.dependencies[i];
          return request !== next.request || mode !== next.mode || key !== next.key;
        })
      )
        return full();
      const id = current.id(file);
      const slot = current.slots.get(id);
      const chunk = Buffer.from(
        '\n' + output.code.slice(0, -2) + ',' + id + ',' + JSON.stringify(current.refs.get(id)) + ');',
      );
      edits.push({ slot, chunk });
    }
    const transformed = performance.now();
    // CLI writes finish synchronously before the next batch. Library callers
    // keep their own immutable output, even when a later edit has equal size.
    const { offsets } = current;
    const sorted = edits.sort((a, b) => a.slot - b.slot);
    const delta = sorted.reduce(
      (sum, { slot, chunk }) => sum + chunk.length - (offsets[slot + 1] - offsets[slot]),
      0,
    );
    const bytes = current.buffer.length + delta;
    const inPlace =
      reuseOutput && sorted.every(({ slot, chunk }) => chunk.length === offsets[slot + 1] - offsets[slot]);
    const code = inPlace ? current.buffer : Buffer.allocUnsafe(bytes);
    let cursor = 0,
      shift = 0,
      adjusted = 0;
    for (const { slot, chunk } of sorted) {
      const start = offsets[slot],
        end = offsets[slot + 1];
      if (!inPlace) current.buffer.copy(code, cursor + shift, cursor, start);
      chunk.copy(code, start + shift);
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
      engine: 'standalone',
      modules: current.modules,
      assets: current.assets,
      transformed: files.size,
      hits: current.modules - files.size,
      timings: {
        incremental: true,
        graphAndTransforms: +(transformed - start).toFixed(2),
        linkAndMap: +(performance.now() - transformed).toFixed(2),
        total: +(performance.now() - start).toFixed(2),
      },
    };
  }
  return {
    async build(files) {
      if (closed) throw Error('Watch session closed');
      try {
        return await update(files);
      } catch (error) {
        await reset();
        throw error;
      }
    },
    async close() {
      closed = true;
      await reset();
    },
  };
}
module.exports = { incremental };
