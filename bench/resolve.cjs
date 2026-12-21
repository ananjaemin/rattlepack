const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const { resolve } = require('metro-resolver');
const { performance } = require('node:perf_hooks');
const bin = path.resolve(__dirname, '../.darwin/rattlepack');
const baseline = process.env.RATTLEPACK_BASELINE;
const paired = process.env.PAIRED === '1';

function shuffled(rows, seed) {
  const copy = rows.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    const j = Math.floor((seed / 0x100000000) * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
if (baseline && !path.isAbsolute(baseline))
  throw Error('RATTLEPACK_BASELINE must be an absolute path');
const root = fs.realpathSync(process.argv[2]);
const app = createRequire(path.join(root, 'package.json'));
process.chdir(root);
const Metro = app('metro');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rattlebench-'));
const jobs = new Map();
const platform = 'ios';

async function main() {
  const config = await Metro.loadConfig({ cwd: root, maxWorkers: 1 });
  config.resolver.useWatchman = false;
  config.fileMapCacheDirectory = tmp;
  config.cacheStores = [];
  config.reporter = { update() {} };
  if (
    !config.resolver.unstable_enablePackageExports ||
    config.resolver.resolveRequest
  ) {
    throw Error('Use the default React Native resolver with exports enabled');
  }
  config.resolver.resolveRequest = (context, request, target) => {
    const result = context.resolveRequest(context, request, target);
    const origin = context.originModulePath;
    if (
      target === platform &&
      result.type === 'sourceFile' &&
      !path.isAbsolute(request)
    ) {
      const mode = context.isESMImport ? 'import' : 'require';
      const key = [origin, request, target, mode].join('\t');
      if (key.split('\t').length !== 4 || /[\r\n]/.test(key))
        throw Error('Invalid TSV');
      jobs.set(key, {
        key,
        origin,
        request,
        mode,
        expected: result.filePath,
        context,
      });
    }
    return result;
  };
  const bundle = await Metro.runBuild(config, {
    entry: 'index.js',
    platform,
    dev: false,
    minify: false,
    sourceMap: false,
  });
  console.error('bundle', bundle.code.length, 'requests', jobs.size);
  const rows = [...jobs.values()];
  if (!rows.length) throw Error('No source requests captured');
  console.error(
    rows[0].context.unstable_conditionNames,
    rows[0].context.unstable_enablePackageExports
  );
  return run(rows);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(tmp, { recursive: true, force: true }));

function run(rows) {
  function metro(row) {
    return resolve(
      { ...row.context, resolveRequest: undefined },
      row.request,
      platform
    ).filePath;
  }
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const row of rows) {
    if (metro(row) !== row.expected) throw Error('Metro replay diverged');
    row.virtual = row.request.startsWith('metro:');
    row.exported =
      !row.virtual &&
      !row.request.startsWith('.') &&
      !!row.context.getPackageForModule(row.expected)?.packageJson.exports;
    if (row.exported) {
      const legacy = {
        ...row.context,
        resolveRequest: undefined,
        unstable_enablePackageExports: false,
      };
      try {
        row.changed =
          resolve(legacy, row.request, platform).filePath !== row.expected;
      } catch (error) {
        if (
          !(error instanceof require('metro-resolver').InvalidPackageError) &&
          !(error instanceof require('metro-resolver').FailedToResolveNameError)
        )
          throw error;
        row.changed = true;
      }
    }
  }
  const n = Math.min(120, rows.length);
  const sample = Array.from(
    { length: n },
    (_, i) => rows[Math.floor((i * rows.length) / n)]
  );
  const stats = (list) => ({
    total: list.length,
    metroScheme: list.filter((r) => r.virtual).length,
    packageRequests: list.filter(
      (r) => !r.virtual && !r.request.startsWith('.')
    ).length,
    exportsManifests: list.filter((r) => r.exported).length,
    changedWithoutExports: list.filter((r) => r.changed).length,
    importMode: list.filter((r) => r.mode === 'import').length,
  });
  const info = {
    reactNative: app('react-native/package.json').version,
    metro: app('metro/package.json').version,
    resolver: require('metro-resolver/package.json').version,
    node: process.version,
    host: os.cpus()[0].model,
    platform,
    graph: stats(rows),
    sample: stats(sample),
  };
  console.error(info);
  if (!info.sample.exportsManifests)
    console.error('No exports requests sampled');
  function replay(sample, cli) {
    const tsv = path.join(tmp, 'requests.tsv');
    fs.writeFileSync(tsv, sample.map((row) => row.key + '\n').join(''));
    function exec(args, count, executable = bin, order = sample) {
      const proc = spawnSync(executable, args, {
        timeout: 30000,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      });
      if (proc.error) throw proc.error;
      if (proc.status === 1 && args[0] === 'resolve') return [''];
      if (proc.status !== 0 || !proc.stdout.endsWith('\n'))
        throw Error(proc.stderr || 'Invalid output');
      const paths = proc.stdout.slice(0, -1).split('\n');
      if (paths.length !== count) throw Error('Wrong output length');
      if (args[0] === 'batch' && args[2] === '--profile') {
        const stats = JSON.parse(proc.stderr.trimEnd().split('\n').at(-1));
        for (const field of ['cold_us', 'warm_us', 'index_us', 'scans', 'warm_scans']) {
          if (!Number.isSafeInteger(stats[field]) || stats[field] < 0)
            throw Error('Invalid FileMap profile metric ' + field);
        }
        if (executable === bin && (!Number.isSafeInteger(stats.cached_us) ||
            stats.cached_us < 0 || stats.cache_hits !== sample.length))
          throw Error('Resolution cache replay incomplete');
        if (stats.warm_scans !== 0) throw Error('Warm replay rescanned directories');
        for (let i = 0; i < paths.length; i++) {
          if (paths[i] !== order[i % order.length].expected)
            throw Error('FileMap profile path mismatch at output row ' + (i + 1));
        }
        return stats;
      }
      return paths;
    }
    function measure(callback, order = sample) {
      const start = performance.now();
      const output = callback();
      const elapsed = performance.now() - start;
      const diff = order.filter((row, i) => output[i] !== row.expected);
      const missing = output.filter((p) => !p).length;
      if (process.env.DEBUG_BENCH)
        console.error([...new Set(diff.map((row) => row.request))]);
      return {
        ms: +elapsed.toFixed(3),
        missing,
        wrong: diff.length - missing,
        metroSchemeMismatches: diff.filter((row) => row.virtual).length,
        exportsMismatches: diff.filter((row) => row.exported).length,
      };
    }
    const repeat = (fn) => Array.from({ length: 3 }, () => measure(fn));
    const result = {};
    result.metroInProcess = repeat(() => sample.map(metro));
    result.batch = repeat(() => exec(['batch', tsv], sample.length));
    if (baseline)
      result.baseline = repeat(() => exec(['batch', tsv], sample.length, baseline));
    if (baseline && (process.env.PROFILE_BASELINE || (paired && !cli)))
      result.previousProfile = Array.from({ length: 3 }, () =>
        exec(['batch', tsv, '--profile'], sample.length * 2, baseline)
      );
    result.profile = Array.from({ length: 3 }, () =>
      exec(['batch', tsv, '--profile'], sample.length * 2)
    );
    if (paired && !cli) {
      // Prepare contexts outside the timed loop just as native TSV parsing
      // precedes the resolver timer. Keep the original replay above unchanged.
      const prepared = sample.map(row => ({
        ...row,
        context: { ...row.context, resolveRequest: undefined },
      }));
      const lookup = row => resolve(row.context, row.request, platform).filePath;
      prepared.forEach(lookup);
      result.paired = Array.from({ length: 10 }, (_, i) => {
        const seed = 0x524e + i;
        const order = shuffled(prepared, seed);
        fs.writeFileSync(tsv, order.map(row => row.key + '\n').join(''));
        const trial = { seed, first: i % 2 ? 'rattlepack' : 'metro' };
        const timeMetro = () => {
          trial.metroInProcess = measure(() => order.map(lookup), order);
          if (trial.metroInProcess.missing || trial.metroInProcess.wrong)
            throw Error('Paired Metro replay diverged');
        };
        const timeNative = () => {
          trial.profile = exec(['batch', tsv, '--profile'], order.length * 2, bin, order);
        };
        if (i % 2) {
          timeNative();
          timeMetro();
        } else {
          timeMetro();
          timeNative();
        }
        return trial;
      });
    }
    if (cli && !process.env.SKIP_CLI)
      result.cli = repeat(() =>
        sample.map(
          (r) =>
            exec(
              [
                'resolve',
                r.request,
                '--from',
                r.origin,
                '--platform',
                platform,
                ...(r.mode === 'import' ? ['--import'] : []),
              ],
              1
            )[0]
        )
      );
    return result;
  }
  info.graph.times = replay(rows, false);
  info.sample.times = replay(sample, true);
  console.log(JSON.stringify(info, null, 2));
}
