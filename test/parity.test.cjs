const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');
const metro = require('metro-resolver');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rattle pack-')));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const at = name => path.join(root, name);
const origin = at('src/views/App.tsx');

function write(name, text = '') {
  fs.mkdirSync(path.dirname(at(name)), { recursive: true });
  fs.writeFileSync(at(name), text);
}

for (const file of [
  'src/views/App.tsx', 'src/views/raw', 'src/views/raw.ios.js',
  'src/views/file.js', 'src/views/file.ios.js',
  'src/views/Button.tsx', 'src/views/Button.native.tsx', 'src/views/Button.ios.tsx',
  'src/views/priority.js', 'src/views/priority.ios.tsx',
  'src/views/config.json', 'src/views/config.ios.ts',
  'src/views/list/index.native.jsx', 'src/views/list/index.jsx',
  'src/views/dual.js', 'src/views/dual/index.js',
  'src/tools.ts', 'src/space name.android.js',
  'node_modules/dep/index.js', 'src/node_modules/dep/index.ts',
  'node_modules/@org/lib/utils/init.android.ts',
  'node_modules/webpkg/browser.js', 'node_modules/webpkg/main.js',
  'node_modules/pkg/main.js', 'node_modules/pkg/mobile.ios.ts',
  'node_modules/fallback/entry/index.js', 'workspace/index.ts',
]) write(file);
write('node_modules/pkg/package.json', JSON.stringify({
  name: 'pkg', main: 'main.js', 'react-native': './mobile',
}));
write('node_modules/webpkg/package.json', JSON.stringify({ browser: './browser', main: './main' }));
write('node_modules/fallback/package.json', JSON.stringify({ main: './entry' }));
fs.symlinkSync(at('workspace'), at('node_modules/linked'), 'dir');

function readPackage(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

const context = {
  originModulePath: origin,
  sourceExts: ['js', 'jsx', 'json', 'ts', 'tsx'],
  mainFields: ['react-native', 'browser', 'main'],
  preferNativePlatform: true,
  unstable_enablePackageExports: false,
  nodeModulesPaths: [],
  assetExts: new Set(),
  getPackage: readPackage,
  getPackageForModule(file) {
    for (let dir = path.dirname(file); dir.startsWith(root); dir = path.dirname(dir)) {
      const packageJson = readPackage(path.join(dir, 'package.json'));
      if (packageJson) {
        return { rootPath: dir, packageJson, packageRelativePath: path.relative(dir, file) };
      }
    }
    return null;
  },
  fileSystemLookup(file) {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return { exists: false };
    return { exists: true, type: stat.isDirectory() ? 'd' : 'f', realPath: fs.realpathSync(file) };
  },
};

const cases = [
  ["./missing/../Button", "ios", "src/views/Button.ios.tsx"],
  ['./raw', 'ios', 'src/views/raw'],
  ['./file.js', 'ios', 'src/views/file.js'],
  ['./Button', 'ios', 'src/views/Button.ios.tsx'],
  ['./Button', 'android', 'src/views/Button.native.tsx'],
  ['./priority', 'ios', 'src/views/priority.js'],
  ['./config', 'ios', 'src/views/config.json'],
  ['./list', 'ios', 'src/views/list/index.native.jsx'],
  ['./dual', 'ios', 'src/views/dual.js'],
  ['./dual/', 'ios', 'src/views/dual/index.js'],
  ['../tools', 'ios', 'src/tools.ts'],
  [at('src/space name'), 'android', 'src/space name.android.js'],
  ['dep', 'ios', 'src/node_modules/dep/index.ts'],
  ['@org/lib/utils/init', 'android', 'node_modules/@org/lib/utils/init.android.ts'],
  ['pkg', 'ios', 'node_modules/pkg/mobile.ios.ts'],
  ['webpkg', 'ios', 'node_modules/webpkg/browser.js'],
  ['fallback', 'ios', 'node_modules/fallback/entry/index.js'],
  ['linked', 'ios', 'workspace/index.ts'],
  ['./not-found', 'ios', null],
  ['rattlepack-fixture-missing', 'android', null],
];

for (const [request, platform, expected] of cases) {
  test(`Metro parity: ${request} (${platform})`, () => {
    const resolve = () => metro.resolve(context, request, platform);
    let output = '';
    if (expected === null) {
      assert.throws(resolve, request.startsWith('.') ?
        metro.FailedToResolvePathError : metro.FailedToResolveNameError);
    } else {
      const result = resolve();
      assert.equal(result.filePath, at(expected));
      output = result.filePath;
    }
    const run = spawnSync(binary, ['resolve', request, '--from', origin, '--platform', platform],
      { encoding: 'utf8', timeout: 5000 });
    if (run.error) throw run.error;
    assert.equal(run.status, expected === null ? 1 : 0, run.stderr);
    assert.equal(run.stdout.trimEnd(), output);
  });
}

test('invalid nearer package does not fall through to an ancestor', () => {
  write('src/node_modules/broken/package.json', '{"main":"missing"}');
  write('node_modules/broken/index.js');
  assert.throws(() => metro.resolve(context, 'broken', 'ios'), metro.InvalidPackageError);
  const run = spawnSync(binary, ['resolve', 'broken', '--from', origin, '--platform', 'ios'],
    {encoding: 'utf8'});
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Invalid package entry/);
});

test('comparison hook keeps Metro authoritative, including custom results', () => {
  const {compareResolver} = require('../metro.cjs');
  const reports = [];
  const compare = compareResolver(undefined, report => reports.push(report));
  const ctx = {...context, resolveRequest: metro.resolve};
  assert.equal(compare(ctx, './Button', 'ios').filePath, at('src/views/Button.ios.tsx'));
  assert.equal(reports.length, 0);
  const override = {type: 'sourceFile', filePath: at('virtual.js')};
  const custom = compareResolver(() => override, report => reports.push(report));
  assert.equal(custom(ctx, './Button', 'ios'), override);
  assert.equal(reports.length, 1);
  assert.equal(reports[0].rattlepack, at('src/views/Button.ios.tsx'));
});
