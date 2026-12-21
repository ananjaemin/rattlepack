const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

function fixture(t, files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'file map-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const at = name => path.join(root, name);
  for (const file of ['src/entry.js', ...files]) {
    fs.mkdirSync(path.dirname(at(file)), {recursive: true});
    fs.writeFileSync(at(file), '');
  }

  function batch(cases, profile = false) {
    const file = at('requests.tsv');
    fs.writeFileSync(file, cases.map(([request, , platform = 'ios']) =>
      [at('src/entry.js'), request, platform, 'require'].join('\t')).join('\n'));
    const result = spawnSync(binary, ['batch', file, ...(profile ? ['--profile'] : [])],
      {encoding: 'utf8', timeout: 5000});
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stderr);
    const expected = cases.map(([, target]) => target ? at(target) : '').join('\n') + '\n';
    assert.equal(result.stdout, profile ? expected.repeat(2) : expected);
    if (profile) {
      const stats = JSON.parse(result.stderr);
      assert.ok(Number.isInteger(stats.scans) && stats.scans > 0);
      assert.equal(stats.warm_scans, 0);
      for (const key of ['cold_us', 'warm_us']) {
        assert.ok(Number.isFinite(stats[key]) && stats[key] >= 0, key);
      }
    }
  }
  return {at, batch};
}

test('FileMap reuses directory listings for hits and misses across both profile passes', t => {
  const {batch} = fixture(t, [
    'src/app.json', 'src/App.tsx', 'src/card/index.ios.ts', 'src/card/index.native.ts',
    'src/card.js', 'src/list/index.jsx', 'src/list/item.js', 'src/card/item.ts',
  ]);
  batch([
    ['./App', 'src/App.tsx'],
    ['./app', 'src/app.json'],
    ['./APP', null],
    ['./card', 'src/card.js'],
    ['./card/', 'src/card/index.ios.ts'],
    ['./card/', 'src/card/index.native.ts', 'android'],
    ['./list', 'src/list/index.jsx'],
    ['./list/item', 'src/list/item.js'],
    ['./card/item', 'src/card/item.ts'],
    ['./list/unknown', null],
    ['./missing/item', null],
    ['./App', 'src/App.tsx'],
    ['./list/unknown', null],
  ], true);
});

test('FileMap follows file and directory links and skips dangling symlinks', t => {
  const {at, batch} = fixture(t, ['lib/index.js', 'src/icon.native.ts']);
  fs.symlinkSync('../lib', at('src/linked'), 'dir');
  fs.symlinkSync('../lib/index.js', at('src/reexport.js'));
  fs.symlinkSync('missing.js', at('src/icon.ios.ts'));
  fs.symlinkSync('missing', at('src/broken'), 'dir');
  batch([
    ['./linked', 'lib/index.js'],
    ['./reexport', 'lib/index.js'],
    ['./icon', 'src/icon.native.ts'],
    ['./broken/index', null],
    ['./linked/index.js', 'lib/index.js'],
  ]);
});

test('FileMap rebuilds positive and negative entries on each batch invocation', t => {
  const {at, batch} = fixture(t, ['src/old.js', 'src/button.native.ts']);
  batch([['./old', 'src/old.js'], ['./new', null], ['./button', 'src/button.native.ts']]);
  fs.renameSync(at('src/old.js'), at('src/new.js'));
  fs.writeFileSync(at('src/button.ios.ts'), '');
  batch([['./old', null], ['./new', 'src/new.js'], ['./button', 'src/button.ios.ts']]);
});
