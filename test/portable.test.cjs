'use strict';
// The same sources give the same bytes: in another folder, language and time
// zone, with more workers, from the cache, and on another Mac.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQmQAAAAASUVORK5CYII=';
const FILES = {
  'package.json': '{"private":true}',
  'index.js': `import App, {load} from './App';
import {total} from './src/total';
import data from './data.json';
import {flow} from 'flow-library';
globalThis.result = [App, load, total([1n, 2n]), data, flow({a: 1}), require('./cycle-a')];`,
  'App.tsx': `import {tint as color, type Tint} from 'exports-library';
import icon from './images/icon.png';
enum Size { Small = 1, Large = Small << 2 }
export default class App<T extends Tint> {
  #size: Size = Size.Large;
  static title = '한국어 🐍';
  render = (props: {size?: Size; rest?: T}) => {
    const {size = this.#size, ...rest} = props;
    return <view size={size} color={color} icon={icon} {...rest}><>{props.rest ?? 'none'}</></view>;
  };
}
export async function* load(urls: string[]) { for await (const url of urls) yield import('./src/later').then(m => m.default(url)); }`,
  'src/total.ts': 'export const total = (all: bigint[]) => all.reduce((sum, one) => sum + one, 0n);',
  'src/later.js': 'export default url => url?.replace(/(?<name>a+)/u, "$<name>") ?? __DEV__;',
  'data.json': '{"name":"데이터","list":[1,2.5,null]}',
  'cycle-a.js': 'exports.a = 1; exports.b = require("./cycle-b").b;',
  'cycle-b.js': 'exports.b = require("./cycle-a").a + 1;',
  'node_modules/flow-library/package.json': '{"name":"flow-library","main":"main"}',
  'node_modules/flow-library/main.js':
    '// @flow\nexport const flow = <T: {...}>(value: T): $ReadOnly<T> => ({...value});',
  'node_modules/exports-library/package.json':
    '{"name":"exports-library","exports":{".":{"react-native":"./native.mjs","default":"./other.js"}}}',
  'node_modules/exports-library/native.mjs':
    'export * from "./tint.mjs"; export {tint as default} from "./tint.mjs";',
  'node_modules/exports-library/tint.mjs': 'export const tint = "teal";',
  'node_modules/react/package.json': '{"name":"react"}',
  'node_modules/react/jsx-runtime.js':
    'exports.jsx = exports.jsxs = (type, props) => ({type, props}); exports.Fragment = "fragment";',
  'node_modules/react/jsx-dev-runtime.js':
    'exports.jsxDEV = (type, props) => ({type, props}); exports.Fragment = "fragment";',
  'node_modules/react-native/package.json': '{"name":"react-native"}',
  'node_modules/react-native/setup-env.js': '',
  'node_modules/@react-native/js-polyfills/package.json': '{}',
  'node_modules/@react-native/js-polyfills/console.js': '',
  'node_modules/@react-native/js-polyfills/error-guard.js': '',
  'node_modules/react-native/asset-registry.js': 'exports.registerAsset = asset => asset;',
};
// CI builds the fixture on another machine. After a change that is meant to
// change the output, such as a new SWC, replace these with the digests from the failed test.
const EXPECTED = {
  ios: 'a17d32ef5666df0df7c3eb52a74eebdce64049215592ccba45aa6c0251386811',
  android: '8ca1094e604debc80cdb857ccdcdc358232b8c82eee51441f3274566f292a3c0',
  dev: '2409b96fe8d23eedf683fbfc171d8812b08efd5754283b7bbabebf8356f66859',
};

function project(t, name) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'app');
  for (const [file, text] of Object.entries(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  fs.mkdirSync(path.join(root, 'images'));
  for (const scale of ['', '@2x', '@3x'])
    fs.writeFileSync(path.join(root, `images/icon${scale}.png`), PNG, 'base64');
  return { dir, root };
}

function build({ dir, root }, { workers, args, env }) {
  const out = path.join(dir, 'out');
  fs.rmSync(out, { recursive: true, force: true });
  const files = { '--out': 'main.jsbundle', '--map': 'main.jsbundle.map', '--assets': 'assets' };
  const report = execFileSync(
    process.execPath,
    [
      path.join(__dirname, '../bundle/cli.cjs'),
      ...['index.js', '--root', root, '--workers', String(workers), ...args],
      ...Object.entries(files).flatMap(([option, file]) => [option, path.join(out, file)]),
    ],
    { encoding: 'utf8', env: { ...process.env, ...env, RATTLEPACK_CACHE_DIR: path.join(dir, 'cache') } },
  );
  const digest = createHash('sha256');
  for (const name of fs.readdirSync(out, { recursive: true }).sort()) {
    const file = path.join(out, name);
    if (fs.statSync(file).isFile()) digest.update(`${name}\0`).update(fs.readFileSync(file)).update('\0');
  }
  return { digest: digest.digest('hex'), report: JSON.parse(report), root, out };
}

for (const [name, args] of Object.entries({
  ios: ['--platform', 'ios'],
  android: ['--platform', 'android'],
  dev: ['--platform', 'ios', '--dev'],
})) {
  test(`the same bytes everywhere: ${name}`, (t) => {
    const one = project(t, 'rp-one-');
    const two = project(t, 'rp-another-folder-');
    const first = build(one, { workers: 1, args, env: { LANG: 'C', LC_ALL: 'C', TZ: 'UTC' } });
    const second = build(two, {
      workers: 4,
      args,
      env: { LANG: 'tr_TR.UTF-8', LC_ALL: 'tr_TR.UTF-8', TZ: 'Asia/Kathmandu' },
    });
    const cached = build(two, { workers: 2, args, env: {} });
    assert.equal(second.digest, first.digest);
    assert.ok(cached.report.transformHits > 0 && cached.report.transformed === 0);
    assert.equal(cached.digest, first.digest);
    assert.equal(first.digest, EXPECTED[name]);
  });
}
