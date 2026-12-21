const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resolution cache-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const at = name => path.join(root, name);
  function write(name, text = '') {
    fs.mkdirSync(path.dirname(at(name)), {recursive: true});
    fs.writeFileSync(at(name), text);
  }
  write('a/index.js');
  write('b/index.js');

  function check(rows, profile = false) {
    write('requests.tsv', rows.map(([dir, request, platform, mode]) =>
      [at(dir + '/index.js'), request, platform, mode].join('\t')).join('\n'));
    const args = ['batch', at('requests.tsv')];
    if (profile) args.push('--profile');
    const result = spawnSync(binary, args, {encoding: 'utf8', timeout: 5000});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    const expected = rows.map(([, , , , file]) => file ? at(file) : '').join('\n') + '\n';
    assert.equal(result.stdout, expected.repeat(profile ? 2 : 1));
    if (profile) {
      const stats = JSON.parse(result.stderr.trimEnd().split('\n').at(-1));
      assert.equal(stats.cache_hits, rows.length, 'every replayed key, including misses, should hit');
      assert.ok(Number.isSafeInteger(stats.cached_us) && stats.cached_us >= 0);
      assert.equal(stats.warm_scans, 0);
    }
  }
  return {at, write, check};
}

test('resolution cache isolates origin, request, platform and import mode', t => {
  const {write, check} = fixture(t);
  for (const file of [
    'a/button.ios.ts', 'a/button.android.ts', 'b/button.native.ts',
    'b/other.js', 'node_modules/dual/esm.js', 'node_modules/dual/cjs.js',
  ]) write(file);
  write('node_modules/dual/package.json', JSON.stringify({
    exports: {import: './esm.js', require: './cjs.js'},
  }));
  const rows = [
    ['a', './button', 'ios', 'require', 'a/button.ios.ts'],
    ['a', './other', 'ios', 'require', null],
    ['b', './button', 'ios', 'require', 'b/button.native.ts'],
    ['b', './other', 'ios', 'require', 'b/other.js'],
    ['a', './button', 'android', 'require', 'a/button.android.ts'],
    ['a', 'dual', 'ios', 'import', 'node_modules/dual/esm.js'],
    ['a', 'dual', 'ios', 'require', 'node_modules/dual/cjs.js'],
    ['a', './button', 'windows', 'require', null],
  ];
  const mixed = [...rows, ...rows.slice().reverse()];
  check(mixed);
  check(mixed, true);
});

test('positive and negative results expire between invocations', t => {
  const {at, write, check} = fixture(t);
  write('a/old.js');
  const rows = [
    ['a', './old', 'ios', 'require', 'a/old.js'],
    ['a', './new', 'ios', 'require', null],
  ];
  check([...rows, ...rows]);
  fs.renameSync(at('a/old.js'), at('a/new.js'));
  rows[0][4] = null;
  rows[1][4] = 'a/new.js';
  check([...rows, ...rows]);
  check(rows, true);
});

test('shared search plans preserve platform-dependent fallback and shadowing', t => {
  const {write, check} = fixture(t);
  write('a/node_modules/lib/src/Button.ios.js');
  write('node_modules/lib/src/Button.native.js');
  write('a/node_modules/lib/package.json', JSON.stringify({
    exports: {'./src/Button': {import: './esm.js', require: './missing.js'}},
  }));
  write('a/node_modules/lib/esm.js');
  write('a/Widget.ios.ts');
  write('a/Widget/index.android.js');
  const rows = [
    ['a', 'lib/src/Button', 'android', 'require', 'node_modules/lib/src/Button.native.js'],
    ['a', 'lib/src/Button', 'ios', 'require', 'a/node_modules/lib/src/Button.ios.js'],
    ['a', 'lib/src/Button', 'ios', 'import', 'a/node_modules/lib/esm.js'],
    ['b', 'lib/src/Button', 'ios', 'import', 'node_modules/lib/src/Button.native.js'],
    ['a', './Widget', 'ios', 'require', 'a/Widget.ios.ts'],
    ['a', './Widget', 'android', 'require', 'a/Widget/index.android.js'],
  ];
  check(rows, true);
  check(rows.reverse(), true);
});
