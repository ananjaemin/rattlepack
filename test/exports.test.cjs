const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, test} = require('node:test');
const metro = require('metro-resolver');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'exports test-')));
after(() => fs.rmSync(root, {recursive: true, force: true}));
const origin = path.join(root, 'App.tsx');
fs.writeFileSync(origin, '');

function fixture(name, exports, files, linked = false) {
  const location = path.join(root, 'node_modules', name);
  const dir = linked ? path.join(root, 'workspace', name) : location;
  fs.mkdirSync(dir, {recursive: true});
  if (linked) fs.symlinkSync(dir, location, 'dir');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name, main: './legacy.js', exports}));
  for (const file of ['legacy.js', ...files]) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, '');
  }
}

const readPackage = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
const context = {
  originModulePath: origin,
  sourceExts: ['js', 'jsx', 'json', 'ts', 'tsx'],
  mainFields: ['react-native', 'browser', 'main'],
  preferNativePlatform: true,
  unstable_enablePackageExports: true,
  unstable_conditionNames: ['react-native'],
  unstable_conditionsByPlatform: {},
  nodeModulesPaths: [],
  assetExts: new Set(),
  getPackage: readPackage,
  getPackageForModule(file) {
    for (let dir = file; dir.startsWith(root); dir = path.dirname(dir)) {
      const packageJson = readPackage(path.join(dir, 'package.json'));
      if (packageJson) {
        return {rootPath: dir, packageJson, packageRelativePath: path.relative(dir, file)};
      }
    }
    return null;
  },
  fileSystemLookup(file) {
    const stat = fs.statSync(file, {throwIfNoEntry: false});
    if (!stat) return {exists: false};
    return {exists: true, type: stat.isDirectory() ? 'd' : 'f', realPath: fs.realpathSync(file)};
  },
};

fixture('string-root', './entry.js', ['entry.js', 'entry.ios.js']);
fixture('conditions', {
  'react-native': {import: './esm.js', require: './cjs.js'},
  default: './other.js',
}, ['esm.js', 'cjs.js', 'other.js']);
fixture('ordered', {default: './first.js', 'react-native': './second.js'}, ['first.js', 'second.js']);
fixture('no-match', {'react-native': {browser: './web.js'}, default: './common.js'}, ['common.js']);
fixture('blocked', {'react-native': null, default: './other.js'}, ['other.js']);
fixture('array-root', ['../invalid.js', null, {browser: './web.js'}, './good.js'], ['good.js']);
fixture('array-missing', ['./missing.js', './good.js'], ['good.js']);
fixture('invalid', {'.': './dist/../bad.js'}, ['bad.js']);
fixture('mixed', {'.': './bad.js', default: './bad.js'}, ['bad.js']);
fixture('extensionless', './entry', ['entry.ios.js', 'entry.js']);
fixture('linked', './dist/entry.js', ['dist/entry.js'], true);
fixture('@scope/ui', {
  '.': './root.js',
  './*': './generic/*.js',
  './icons/*': './specific/*.js',
  './icons/*.svg': './svg/*.js',
  './icons/exact': './exact.js',
  './private': null,
}, ['root.js', 'generic/icons/home.js', 'specific/home.js', 'specific/home.svg.js',
  'svg/home.js', 'specific/exact.js', 'exact.js', 'private.native.ts', 'unlisted.ts']);

const cases = [
  ['string-root', 'entry.js'],
  ['conditions', 'cjs.js'],
  ['conditions', 'esm.js', {esm: true}],
  ['ordered', 'first.js'],
  ['no-match', 'common.js'],
  ['blocked', 'legacy.js', {warning: true}],
  ['array-root', 'good.js'],
  ['array-missing', 'legacy.js', {warning: true}],
  ['invalid', 'legacy.js', {warning: true}],
  ['mixed', 'legacy.js', {warning: true}],
  ['extensionless', 'legacy.js', {warning: true}],
  ['linked', 'dist/entry.js'],
  ['@scope/ui', 'root.js'],
  ['@scope/ui/icons/exact', 'exact.js'],
  ['@scope/ui/icons/home', 'specific/home.js'],
  ['@scope/ui/icons/home.svg', 'svg/home.js'],
  ['@scope/ui/private', 'private.native.ts', {warning: true}],
  ['@scope/ui/unlisted', 'unlisted.ts', {warning: true}],
  ['@scope/ui/missing', null, {warning: true}],
];

for (const [request, expected, {esm = false, warning = false} = {}] of cases) {
  test(`exports parity: ${esm ? 'import' : 'require'} ${request}`, () => {
    const warnings = [];
    const ctx = {...context, isESMImport: esm, unstable_logWarning: msg => warnings.push(msg)};
    const resolve = () => metro.resolve(ctx, request, 'ios');
    let output = '';
    if (expected === null) {
      assert.throws(resolve, metro.FailedToResolveNameError);
    } else {
      const name = request.startsWith('@') ? request.split('/').slice(0, 2).join('/') : request;
      output = resolve().filePath;
      assert.equal(output, fs.realpathSync(path.join(root, 'node_modules', name, expected)));
    }
    assert.equal(warnings.length > 0, warning, warnings.join('\n'));
    const args = ['resolve', request, '--from', origin, '--platform', 'ios'];
    if (esm) args.push('--import');
    const run = spawnSync(binary, args, {encoding: 'utf8', timeout: 5000});
    if (run.error) throw run.error;
    assert.equal(run.status, expected === null ? 1 : 0, run.stderr);
    assert.equal(run.stdout.trimEnd(), output);
  });
}

test('batch keeps input order, mode, missing rows and exact file case', () => {
  fixture('@babel/runtime', {'./helpers/*': './helpers/*.js'}, ['helpers/extends.js']);
  fixture('metro-runtime', {'./modules/*': './src/modules/*.js'}, ['src/modules/asyncRequire.js']);
  fs.writeFileSync(path.join(root, 'app.json'), '{}');
  const file = path.join(root, 'requests.tsv');
  const rows = [
    ['conditions', 'require', 'node_modules/conditions/cjs.js'],
    ['conditions', 'import', 'node_modules/conditions/esm.js'],
    ['./missing', 'require', ''],
    ['./App', 'import', 'App.tsx'],
    ['metro:babel-runtime/helpers/extends', 'require', 'node_modules/@babel/runtime/helpers/extends.js'],
    ['metro:runtime/modules/asyncRequire', 'require', 'node_modules/metro-runtime/src/modules/asyncRequire.js'],
  ];
  fs.writeFileSync(file, rows.map(([name, mode]) => [name.startsWith('metro:') ? root + '/.' : origin, name, 'ios', mode].join('\t')).join('\n'));
  const result = spawnSync(binary, ['batch', file], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.slice(0, -1).split('\n'),
    rows.map(([, , name]) => name && path.join(root, name)));
});

test('Metro hook forwards ESM mode', () => {
  const {compareResolver} = require('../metro.cjs');
  const reports = [];
  const ctx = {...context, isESMImport: true, resolveRequest: metro.resolve};
  compareResolver(undefined, report => reports.push(report))(ctx, 'conditions', 'ios');
  assert.deepEqual(reports, []);
});
