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
  const source = fs.readFileSync(file, 'utf8');
  const out = path.join(dir, platform + '.js');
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
  let initial, start;
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const now = performance.now();
      const { modules, transformed, timings } = JSON.parse(line);
      const bytes = fs.readFileSync(out);
      if (!initial) {
        initial = bytes;
        console.error(platform, modules, initial.length, timings);
      } else {
        const i = samples.length + 1;
        if (i === 20) assert.ok(bytes.equals(initial), 'restore failed');
        else assert.ok(bytes.includes('__RATTLE_CACHE_PROBE__=' + (100 + i)), 'wrong edit');
        assert.equal(transformed, 1);
        assert.ok(timings.incremental);
        const sample = {
          elapsed: +(now - start).toFixed(2),
          emit: timings.emitTotal,
          transform: timings.graphAndTransforms,
        };
        samples.push(sample);
        console.error(i, sample);
        if (i === 20) return { modules, bytes: initial.length, samples };
      }
      await delay(150);
      const n = samples.length + 1;
      start = performance.now();
      fs.writeFileSync(
        file,
        n === 20 ? source : source + '\nglobalThis.__RATTLE_CACHE_PROBE__=' + (100 + n) + ';\n',
      );
    }
    throw Error('Watch exited early');
  } finally {
    clearTimeout(timer);
    child.kill('SIGTERM');
    await exit;
    if (fs.readFileSync(file, 'utf8') !== source) fs.writeFileSync(file, source);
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
