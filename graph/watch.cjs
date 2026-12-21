'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {once} = require('node:events');
const {parseArgs} = require('node:util');
const {createSession} = require('./incremental.cjs');

async function main() {
  const {values, positionals} = parseArgs({allowPositionals:true, options:{
    root:{type:'string', multiple:true}, platform:{type:'string', default:'ios'},
    workers:{type:'string', default:'4'}, debounce:{type:'string', default:'80'},
  }});
  const workers = Number(values.workers);
  const delay = Number(values.debounce);
  if (positionals.length !== 1 || !Number.isInteger(workers) || workers < 1 || workers > 16 ||
      !Number.isInteger(delay) || delay < 0 || delay > 2000 || !/^[\w-]+$/.test(values.platform))
    throw Error('Usage: rattlepack watch ENTRY [--root DIR ...] [--workers 1..16] [--platform ios] [--debounce 0..2000]');
  const entry = fs.realpathSync(positionals[0]);
  const roots = (values.root ?? [path.dirname(entry)]).map(file => fs.realpathSync(file))
    .sort((a,b) => a.length - b.length);
  const unique = roots.filter((dir,i) => !roots.slice(0,i).some(parent =>
    dir === parent || dir.startsWith(parent + path.sep)));
  if (!unique.every(dir => fs.statSync(dir).isDirectory()) ||
      !unique.some(dir => entry.startsWith(dir + path.sep)))
    throw Error('Watch roots must be directories covering the entry file');

  const session = createSession(entry, {workers, platform:values.platform});
  const watchers = [];
  let poll, timer, firstEvent, revision, closing;
  let busy = false, pending = false, failed = false;
  let raced = new Set();

  function stop(error) {
    if (closing) return closing;
    if (error && error.code !== 'EPIPE') {
      console.error(error.message);
      process.exitCode = 1;
    }
    clearTimeout(timer);
    clearInterval(poll);
    for (const watcher of watchers) watcher.close();
    closing = session.close();
    return closing;
  }

  function schedule() {
    if (closing) return;
    firstEvent ??= Date.now();
    clearTimeout(timer);
    // Bound latency even when editor or generator writes never go quiet.
    timer = setTimeout(() => {
      firstEvent = undefined;
      rebuild().catch(stop);
    }, Math.min(delay, Math.max(0, firstEvent + 2000 - Date.now())));
  }

  async function rebuild() {
    if (closing) return;
    if (busy) { pending = true; return; }
    busy = true;
    try {
      // Normally the session checks only observed inputs. An edit racing a
      // build may precede its final stat snapshot, so explicitly replay it.
      const hints = raced;
      raced = new Set();
      let reply;
      try { reply = await session.build([...hints], revision); }
      catch (error) {
        for (const file of hints) raced.add(file);
        if (!closing && failed !== error.message) console.error(JSON.stringify({error:error.message}));
        failed = error.message;
        return;
      }
      if (closing || (!failed && revision === reply.revision)) return;
      failed = false;
      revision = reply.revision;
      if (!process.stdout.write(JSON.stringify(reply) + '\n')) await once(process.stdout, 'drain');
    } finally {
      busy = false;
      if (pending) { pending = false; schedule(); }
    }
  }

  process.once('SIGTERM', () => stop());
  process.once('SIGINT', () => stop());
  process.stdout.on('error', stop);
  try {
    for (const root of unique) {
      const watcher = fs.watch(root, {recursive:true}, (_, name) => {
        if (name && /(?:^|\/)(?:\.git|\.darwin|node_modules\/\.cache)(?:\/|$)/.test(name)) return;
        if (busy) {
          if (!name || raced.size >= 512) {
            raced.clear();
            raced.add(root);
          } else if (!raced.has(root)) raced.add(path.resolve(root, name));
        }
        schedule();
      });
      watcher.on('error', stop);
      watchers.push(watcher);
    }
    // Platforms may coalesce writes that occur inside one delivery window.
    poll = setInterval(() => {
      if (!busy && firstEvent === undefined) rebuild().catch(stop);
    }, 2000);
    await rebuild();
  } catch (error) { await stop(error); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
