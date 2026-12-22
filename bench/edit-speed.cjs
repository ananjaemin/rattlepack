'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createInterface } = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { once } = require('node:events');

async function run(dir, platform) {
  const root = path.join(dir, 'rocket');
  const file = path.join(root, 'app/register.ts');
  const packages = process.env.IMPORT_EDITS === 'packages';
  const names = ['lodash-es', 'date-fns', 'ramda'];
  const fresh = process.env.IMPORT_EDITS === 'fresh';
  const additions = Array.from({ length: 20 }, (_, i) => 'bench-fresh-' + (i + 1));
  const imports = process.env.IMPORT_EDITS === '1';
  const extra = path.join(root, 'app/bench-extra.ts');
  const source = fs.readFileSync(file, 'utf8');
  const out = path.join(dir, platform + '.js');
  if (imports) fs.writeFileSync(extra, 'globalThis.__EXTRA_BENCH_MODULE__=1;\n', { flag: 'wx' });
  const created = [];
  try {
    if (fresh) {
      for (const [i, name] of additions.entries()) {
        const target = path.join(root, 'app', name + '.ts');
        fs.writeFileSync(target, 'globalThis.__FRESH_' + (i + 1) + '__=' + (101 + i) + ';\n', { flag: 'wx' });
        created.push(target);
      }
    }
    return await measure();
  } finally {
    for (const target of created) fs.unlinkSync(target);
  }
  async function measure() {
    const child = spawn(
      process.execPath,
      [
        require.resolve('../bundle/cli.cjs'),
        'index.js',
        '--root',
        root,
        '--watch',
        '--platform',
        platform,
        '--workers',
        '3',
        '--worklets',
        '--polyfill',
        'expo/virtual/streams.js',
        '--out',
        out,
      ],
      {
        env: { ...process.env, NODE_ENV: 'production', RATTLEPACK_CACHE_DIR: path.join(dir, 'cache') },
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    );
    const exit = once(child, 'exit');
    const timer = setTimeout(() => child.kill('SIGTERM'), 600000);
    const samples = [];
    let initial, start, prior;
    try {
      for await (const line of createInterface({ input: child.stdout })) {
        const now = performance.now();
        const { modules, transformed, timings } = JSON.parse(line);
        const bytes = fs.readFileSync(out);
        if (!initial) {
          prior = modules;
          initial = bytes;
          console.error(platform, modules, initial.length, timings);
        } else {
          const i = samples.length + 1;
          if (packages) {
            assert.ok(timings.relink && !timings.layoutHit);
            assert.ok(modules - prior > 64);
            assert.equal(transformed, modules - prior + 1);
            for (let j = 1; j <= names.length; j++)
              assert.equal(bytes.includes('__LARGE_' + j + '__'), j <= i);
          } else if (fresh) {
            assert.ok(timings.relink && !timings.layoutHit);
            for (let j = 1; j <= 20; j++)
              assert.equal(bytes.includes('__FRESH_' + j + '__=' + (100 + j)), j <= i);
          } else if (imports ? i % 2 === 0 : i === 20) assert.ok(bytes.equals(initial), 'restore failed');
          else assert.ok(bytes.includes('__RATTLE_CACHE_PROBE__=' + (100 + i)), 'wrong edit');
          if (imports) {
            assert.ok(timings.relink);
            assert.equal(bytes.includes('__EXTRA_BENCH_MODULE__'), i % 2 === 1);
          }
          if (!packages) {
            const expected = fresh || (imports && i % 2) ? 2 : 1;
            assert.equal(transformed, imports && timings.layoutHit ? 0 : expected);
          }
          assert.ok(timings.incremental);
          const sample = {
            ...(packages
              ? { name: names[i - 1], added: modules - prior, transformed, link: timings.linkAndMap }
              : {}),
            ...(imports ? { change: i % 2 ? 'add' : 'remove', layoutHit: !!timings.layoutHit } : {}),
            ...(fresh
              ? { newModule: additions[i - 1], layoutHit: !!timings.layoutHit, link: timings.linkAndMap }
              : {}),
            elapsed: +(now - start).toFixed(2),
            emit: timings.emitTotal,
            transform: timings.graphAndTransforms,
          };
          prior = modules;
          samples.push(sample);
          console.error(i, sample);
          if (i === (packages ? names.length : 20)) return { modules, bytes: initial.length, samples };
        }
        await delay(150);
        const n = samples.length + 1;
        const next = packages
          ? source +
            names
              .slice(0, n)
              .map(
                (name, k) =>
                  `\nimport * as pkg${k + 1} from '${name}'; globalThis.__LARGE_${k + 1}__=pkg${k + 1};\n`,
              )
              .join('')
          : fresh
            ? source +
              additions
                .slice(0, n)
                .map((name) => "\nimport './" + name + "';")
                .join('')
            : (imports ? n % 2 === 0 : n === 20)
              ? source
              : source +
                (imports ? "\nimport './bench-extra';" : '') +
                '\nglobalThis.__RATTLE_CACHE_PROBE__=' +
                (100 + n) +
                ';\n';
        start = performance.now();
        fs.writeFileSync(file, next);
      }
      throw Error('Watch exited early');
    } finally {
      clearTimeout(timer);
      child.kill('SIGTERM');
      await exit;
      if (imports) fs.unlinkSync(extra);
      if (fs.readFileSync(file, 'utf8') !== source) fs.writeFileSync(file, source);
    }
  }
}
(async () => {
  const dir = fs.realpathSync(process.argv[2]);
  const result = {
    cpu: require('node:os').cpus()[0].model,
    node: process.version,
    revision: require('./full-app.json').revision,
    platforms: {},
  };
  for (const platform of process.argv.slice(3)) result.platforms[platform] = await run(dir, platform);
  console.log(JSON.stringify(result, null, 2));
})();
