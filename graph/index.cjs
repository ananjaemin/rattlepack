const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const {run} = require('./native.cjs');

// A wide layer can enqueue thousands of edges. Avoid repeatedly shifting
// an array while retaining only a bounded number of consumed references.
class Queue {
  #data = [];
  #head = 0;
  get length() { return this.#data.length - this.#head; }
  push(item) { this.#data.push(item); }
  shift() {
    if (!this.length) return;
    const value = this.#data[this.#head++];
    if (this.#head >= 1024 && this.#head * 2 >= this.#data.length) {
      this.#data = this.#data.slice(this.#head);
      this.#head = 0;
    }
    return value;
  }
}

// The resolver reports modules that a package map disables with this path.
const EMPTY = '\0rattle:empty';
// Errors with a position already start with the file.
function named(file, message) {
  return message.startsWith(file) ? message : file + ': ' + message;
}

// The longest name that is the request, or a directory above it, wins. A name set
// to false has no replacement.
function aliases(map) {
  const names = Object.keys(map ?? {}).sort((a,b)=>b.length-a.length);
  return request=>{
    const name = names.find(name=>request.startsWith(name) && (request.length===name.length || request[name.length]==='/'));
    if (name===undefined) return request;
    return map[name]===false ? undefined : map[name]+request.slice(name.length);
  };
}

function emptyModule() {
  return {path:EMPTY,dependencies:[],output:{code:'__d(function(){});',dependencies:[]}};
}

// The resolver's own list applies without the first argument. Expo needs both.
const extensions = (list,closest) => list ? [list.join(','),...(closest ? ['closest'] : [])] : [];

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

// How many files that need a special tool wait for each worker that has it
// loaded, before another worker loads it too.
const PATIENCE = 8;

function discover(entry, platform, count, cache, stats, session, pipeline) {
  const retained = session?.retained;
  // Workers can still answer after a failure. Nothing may start for them.
  let success = false, stopped = false;
  const modules = new Map();
  const workers = [];
  // The tools that each worker has loaded.
  const ready = new Map();
  const route = pipeline?.route ?? ((from,request)=>[{from,request}]);
  // A rebuild that asks nothing new needs no resolver. A whole app asks several.
  const resolvers = [], closed = [];
  return new Promise((resolve, reject) => {
    const todo = new Queue();
    const optionalByFile = new Map();
    const idle = [];
    const homes = new Map();
    // The files that wait for a worker with their tool.
    const held = new Map();
    const answers = new Map();
    let active = 0;
    let ending = false;
    let waiting = 0, paused = 0, running = 0;

    function add(file) {
      if (modules.has(file)) return;
      modules.set(file, {path: file, dependencies: []});
      if (pipeline || !/\.(json|png|jpe?g|gif|webp|svg|ttf|otf|mp[34]|wav|pdf)$/i.test(file)) todo.push(file);
    }

    function take(test) {
      const at = idle.findIndex(test);
      if (at >= 0) return idle.splice(at, 1)[0];
    }

    function fresh() {
      if (workers.length >= count) return;
      startWorker();
      return idle.pop();
    }

    function give(worker, {file, job, tool}) {
      active++;
      stats.parsed++;
      const tools = ready.get(worker);
      if (tool) tools.set(tool, (tools.get(tool) ?? 0) + 1);
      worker.postMessage({path: file, ...job});
    }

    // Loading Babel or React Native's code generator takes a while, and both run
    // slowly at first. Their files go to workers that have them, and other files
    // to the other workers. The caller has checked that some worker is free.
    function assign(task) {
      const {tool} = task;
      if (!tool) return give(take(worker => !ready.get(worker).size) ?? fresh() ?? idle.pop(), task);
      if (!held.has(tool)) held.set(tool, new Queue());
      held.get(tool).push(task);
      release();
    }

    function release() {
      for (const [tool, queue] of held) {
        const has = worker => ready.get(worker).has(tool);
        while (!paused && queue.length && (idle.length || workers.length < count)) {
          const patient = queue.length <= PATIENCE * workers.filter(has).length;
          const worker = take(has) ?? (patient ? undefined : take(() => true) ?? fresh());
          if (!worker) break;
          give(worker, queue.shift());
        }
      }
    }

    // Parse newly resolved modules immediately, without waiting for siblings.
    function pump() {
      if (stopped) return;
      release();
      while (!paused && todo.length && (idle.length || workers.length < count)) {
        const file = todo.shift();
        if (pipeline) {
          const known = pipeline.known?.(file);
          if (known) {
            stats.reused++;
            keep(known);
            continue;
          }
          let job;
          try { job = pipeline.prepare(file); }
          catch (error) { reject(error); return; }
          if (job.result) {
            stats.reused++;
            modules.get(file).output = job.result;
            enqueue(file,job.result.dependencies.map(edge=>({...edge})));
          } else assign({file, job, tool: pipeline.tool?.(file, job.source)});
          continue;
        }
        const old = retained?.get(file);
        if (old) {
          stats.reused++;
          modules.set(file, old);
          for (const edge of old.dependencies) add(edge.path);
          continue;
        }
        const previous = cache?.get(file);
        if (previous) {
          try {
            // Source identity, not mtime, guards same-size edits. Always
            // resolve edges anew to pick up package or platform changes.
            if (fs.readFileSync(file, 'utf8') === previous.source) {
              stats.reused++;
              enqueue(file, previous.dependencies.map(edge => ({...edge})));
              continue;
            }
          } catch (error) {
            reject(error);
            return;
          }
        }
        if (!idle.length) startWorker();
        active++;
        stats.parsed++;
        idle.pop().postMessage({path: file, retain: !!cache});
      }
      if (!active && !todo.length && !waiting && !ending) {
        if (pipeline?.inputs && idle.length) {
          // All tasks are drained. Collect plugin dependencies once per worker.
          active = idle.length;
          for (const worker of idle.splice(0)) worker.postMessage({path:null});
          return;
        }
        ending = true;
        if (!resolvers.length) return finish();
        for (const {child} of resolvers) child.stdin.end();
      }
    }

    // A module that did not change needs what it needed before.
    function keep(mod) {
      modules.set(mod.path, mod);
      for (const {path} of mod.dependencies) {
        if (path[0] !== '\0') add(path);
        else if (!modules.has(path)) keep(pipeline.known(path));
      }
    }

    function parsed(worker, {path: file, dependencies, source, error, output, inputs}) {
      if (error) return reject(new Error(named(file, error)));
      active--;
      if (inputs) {
        for (const file of inputs) pipeline.inputs.add(file);
        pump();
        return;
      }
      idle.push(worker);
      if (pipeline) {
        modules.get(file).output = output;
        pipeline.save(file,output);
        dependencies = output.dependencies.map(edge=>({...edge}));
      }
      cache?.set(file, {source, dependencies: dependencies.map(edge => ({...edge}))});
      enqueue(file, dependencies);
      pump();
    }

    function enqueue(file, dependencies) {
      modules.get(file).dependencies = dependencies;
      const before = pipeline?.answers?.(file);
      for (const edge of dependencies) {
        if (edge.context) {
          const mod = pipeline.context(file, edge.context, dir => send(dir, 'names\t' + dir, null));
          edge.path = mod.path;
          modules.set(mod.path, mod);
          for (const dep of mod.dependencies) add(dep.path);
          continue;
        }
        if (!edge.request || /[\0\r\n\t]/.test(file + edge.request))
          return reject(new Error('Unsupported control character in module path'));
        const answer = before?.get(edge.mode + edge.request);
        if (answer) {
          edge.path = answer;
          add(answer);
          continue;
        }
        const places = route(file, edge.request);
        if (!places.length) {
          edge.path = EMPTY;
          if (!modules.has(EMPTY)) modules.set(EMPTY, emptyModule());
        } else ask({edge, file, places});
      }
    }

    // Files in one directory often ask for the same module. Ask only once.
    function ask(job) {
      job.place = job.places.shift();
      const {from, request} = job.place;
      const dir = path.dirname(from);
      const key = [dir, request, job.edge.mode].join('\t');
      const answer = answers.get(key);
      if (answer?.jobs) return answer.jobs.push(job);
      if (answer) return answered(job, answer.target);
      const question = {jobs: [job]};
      answers.set(key, question);
      send(dir, [from, request, platform, job.edge.mode].join('\t'), question);
    }

    // A resolver remembers what it saw, so the same one answers for a directory.
    function send(dir, row, question) {
      if (stopped) return;
      if (!homes.has(dir)) homes.set(dir, homes.size % count);
      const resolver = resolvers[homes.get(dir)] ?? start();
      waiting++;
      resolver.pending.push(question);
      if (!resolver.rows.length) process.nextTick(flush, resolver);
      resolver.rows.push(row);
    }

    function flush(resolver) {
      const text = resolver.rows.join('\n') + '\n';
      resolver.rows.length = 0;
      if (resolver.child.stdin.write(text) || resolver.paused) return;
      resolver.paused = true;
      paused++;
    }

    function finish() {
      success = true;
      resolve(modules);
    }

    function start() {
      const child = spawn(binary, [session || pipeline?.observe ? 'observe' : 'stream', ...extensions(pipeline?.sourceExts,pipeline?.closest)], {stdio: ['pipe', 'pipe', 'inherit']});
      const lines = createInterface({input: child.stdout, crlfDelay: Infinity});
      const resolver = {child, lines, pending: new Queue(), rows: [], paused: false};
      resolvers.push(resolver);
      closed.push(new Promise(resolve => child.once('close', resolve)));
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.stdin.on('drain', () => {
        if (resolver.paused) paused--;
        resolver.paused = false;
        pump();
      });
      child.once('close', status => {
        if (status !== 0 || !ending) reject(new Error('Resolver exited unexpectedly (' + status + ')'));
        else if (!--running) finish();
      });
      running++;
      lines.on('line', target => line(resolver, target));
      return resolver;
    }

    function line({pending}, target) {
      if (ending) {
        const [type, file, names] = target.split('\t');
        if (pipeline) pipeline.observe(type, file, names);
        else session?.observed.add(file);
        return;
      }
      const question = pending.shift();
      if (question === undefined) return reject(new Error('Unexpected resolver output'));
      waiting--;
      if (question) {
        const {jobs} = question;
        Object.assign(question, {jobs: null, target});
        for (const job of jobs) answered(job, target);
      }
      pump();
    }

    function answered(job, target) {
      if (!target && pipeline) {
        try { target = pipeline.missing(job.place.from,job.place.request); }
        catch (error) { reject(error); return; }
      }
      if (!target && job.places.length) return ask(job);
      // Consult the original source only for unresolved CommonJS requests.
      // This keeps successful resolution and cached transform replay cheap.
      if (!target && pipeline && job.edge.mode==='require') {
        try {
          const {optionalRequests,missingModule} = require('../standalone/optional.cjs');
          if (!optionalByFile.has(job.file)) {
            const source = fs.readFileSync(job.file,'utf8');
            optionalByFile.set(job.file,optionalRequests(source,job.file));
          }
          if (optionalByFile.get(job.file)?.has(job.edge.request)) {
            const missing = missingModule(job.edge.request);
            modules.set(missing.path,missing);
            target = missing.path;
          }
        } catch (error) { reject(error); return; }
      }
      if (!target) return reject(require('../transform/calls.cjs').unresolved(job.edge.request, job.file));
      job.edge.path = target;
      if (target === EMPTY && !modules.has(EMPTY)) modules.set(EMPTY, emptyModule());
      add(target);
    }
    function startWorker() {
      const worker = session?.pool.pop() ?? (pipeline ? pipeline.worker() : new Worker(require.resolve('./worker.cjs')));
      workers.push(worker);
      ready.set(worker, new Map());
      idle.push(worker);
      worker.on('message', result => parsed(worker, result));
      worker.on('error', reject);
      worker.on('exit', () => {
        if (!ending) reject(new Error('Parser worker stopped unexpectedly'));
      });
    }
    if (!pipeline && !cache?.size) for (let i = 0; i < count; i++) startWorker();
    add(entry);
    for (const file of pipeline?.roots ?? []) add(file);
    pump();
  }).finally(async () => {
    stopped = true;
    for (const {child, lines} of resolvers) {
      lines.close();
      if (child.exitCode === null) child.kill();
    }
    if (session && success) {
      for (const worker of workers) {
        for (const event of ['message', 'error', 'exit']) worker.removeAllListeners(event);
        session.pool.push(worker);
      }
      await Promise.all(closed);
    } else {
      if (success && workers.length && pipeline?.keep) {
        // V8 can leave some workers a third slower than others, for as long as they
        // run. The one that got through the most files is not one of them.
        const files = worker => ready.get(worker).get('babel') ?? 0;
        const worker = workers.reduce((best, worker) => files(worker) > files(best) ? worker : best);
        workers.splice(workers.indexOf(worker), 1);
        for (const event of ['message', 'error', 'exit']) worker.removeAllListeners(event);
        pipeline.keep(worker);
      }
      await Promise.all([...closed, ...workers.map(worker => worker.terminate())]);
    }
  });
}

async function buildGraph(entry, {platform = 'ios', workers = Math.min(4, os.availableParallelism()), changed = []} = {}, cache, session) {
  if (!Number.isInteger(workers) || workers < 1 || workers > 16) throw new Error('Expected 1–16 workers');
  if (!/^[\w-]+$/.test(platform)) throw new Error('Invalid platform');
  entry = fs.realpathSync(entry);
  const stats = {parsed: 0, reused: 0};
  const found = await discover(entry, platform, workers, cache, stats, session);
  if (cache) for (const file of cache.keys()) if (!found.has(file)) cache.delete(file);
  // Assign ids in source order, independently of worker completion order.
  const ids = new Map([[entry, 0]]);
  const modules = [found.get(entry)];
  const edges = [];
  for (const mod of modules) {
    const id = ids.get(mod.path);
    edges.push(id + '\t');
    for (const dep of mod.dependencies) {
      if (!ids.has(dep.path)) {
        ids.set(dep.path, modules.length);
        modules.push(found.get(dep.path));
      }
      edges.push(id + '\t' + ids.get(dep.path));
    }
  }
  if (session) changed = changed.filter(file => ids.has(file));
  const dirty = changed.map(file => {
    const id = ids.get(fs.realpathSync(file));
    if (id == null) throw new Error('Changed module outside graph: ' + file);
    return String(id);
  });
  // Large invalidations exceed the OS argument limit. Send numeric IDs
  // and the adjacency list together.
  const input = Buffer.from(dirty.join(' ') + '\n' + edges.join('\n') + '\n');
  const core = JSON.parse(run(['graph-core', '-'], input, 64 * 1024 * 1024));
  return {modules, ...core, stats};
}

// Keep only the latest reachable source graph. No workers survive a build.
function createGraphBuilder() {
  const cache = new Map();
  return (entry, options) => buildGraph(entry, options, cache);
}

module.exports = {buildGraph, createGraphBuilder, discover, named, aliases, extensions};
