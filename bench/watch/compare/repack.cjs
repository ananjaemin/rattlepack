process.env.NODE_ENV = 'production';
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const edits = require('./edits.cjs');
const root = fs.realpathSync(process.argv[2]),
  entry = path.join(root, 'index.js'),
  out = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rp-repack-'));
const app = require('node:module').createRequire(entry);
process.chdir(root);
const { rspack } = app('@rspack/core'),
  Repack = app('@callstack/repack');
async function main() {
  // Use Re.Pack's bundle defaults, including its .bundle-aware minimizer.
  // Rspack's own default JS minimizer skips this extension.
  const config = require(
    path.join(path.dirname(app.resolve('@callstack/repack')), 'commands/common/config/getRepackConfig.js'),
  );
  const defaults = await config.getRepackConfig('rspack', root);
  const compiler = rspack({
    ...defaults,
    name: 'ios',
    context: root,
    mode: 'production',
    entry: './index.js',
    devtool: false,
    output: { ...defaults.output, path: out },
    resolve: Repack.getResolveOptions('ios', { enablePackageExports: true }),
    module: { rules: [...Repack.getJsTransformRules(), ...Repack.getAssetTransformRules()] },
    plugins: [new Repack.RepackPlugin({ platform: 'ios', logger: false })],
  });
  const samples = [];
  let i = 0,
    start;
  assert.equal(fs.readFileSync(entry, 'utf8'), edits[0].source);
  process.on('exit',()=>fs.rmSync(out,{recursive:true,force:true}));
  const timer = setTimeout(() => {
    console.error('timeout');
    process.exit(1);
  }, 180000);
  process.on('exit', () => fs.writeFileSync(entry, edits[0].source));
  start = performance.now();
  const watcher = compiler.watch({}, (err, stats) => {
    const end = performance.now();
    if (err) throw err;
    if (stats.hasErrors())
      throw Error(stats.toString({ all: false, errors: true, errorDetails: true }).slice(0, 3500));
    const bytes = fs.readFileSync(path.join(out, 'index.bundle'));
    const { marker, kind, added } = edits[i];
    // Ignore any duplicate callback for the prior bytes without restarting the timer.
    if (i > 0 && bytes.includes(edits[i - 1].marker)) {
      console.error('stale callback', i, end - start);
      return;
    }
    assert.ok(bytes.includes(marker), marker);
    assert.equal(bytes.includes('__LARGE__'), added);
    const sample = {
      kind,
      elapsed: +(end - start).toFixed(3),
      verified: +(performance.now() - start).toFixed(3),
      bytes: bytes.length,
      compile: stats.endTime - stats.startTime,
    };
    samples.push(sample);
    console.error(sample);
    if (++i === edits.length) {
      watcher.close(() =>
        compiler.close(() => {
          clearTimeout(timer);
          console.log(JSON.stringify(samples, null, 2));
        }),
      );
    } else
      setTimeout(() => {
        start = performance.now();
        fs.writeFileSync(entry, edits[i].source);
      }, 200);
  });
}
main();
