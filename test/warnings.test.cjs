'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawn,spawnSync} = require('node:child_process');
const {ignoredConfig,unwatched} = require('../bundle/warnings.cjs');

const cli = require.resolve('../bundle/cli.cjs');

function project(t,files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-warn-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const write = (name,text)=>{
    fs.mkdirSync(path.dirname(path.join(base,name)),{recursive:true});
    fs.writeFileSync(path.join(base,name),text);
  };
  write('app/package.json','{}');
  for (const [name,text] of Object.entries(files)) write(name,text);
  return {base,root:path.join(base,'app'),write};
}

// Copied from @react-native-community/template 0.89.1.
const template = {
  'app/babel.config.js':"module.exports = {\n  presets: ['module:@react-native/babel-preset'],\n};\n",
  'app/metro.config.js':`const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
`};

test('the configuration of a new React Native app needs no warning',t=>{
  assert.deepEqual(ignoredConfig(project(t,template).root),[]);
  assert.deepEqual(ignoredConfig(project(t,{}).root),[]);
});

test('changed configurations are reported unless they are used',t=>{
  const {root} = project(t,{
    'app/babel.config.js':template['app/babel.config.js'].replace('],\n',"],\n  plugins: ['react-native-worklets/plugin'],\n"),
    'app/metro.config.js':template['app/metro.config.js'].replace('{};',"{watchFolders: ['../packages']};")});
  const metro = 'metro.config.js is not used. Rattlepack reads its settings from rattlepack.json.';
  assert.deepEqual(ignoredConfig(root),['babel.config.js is not used. Pass --babel to run it.',metro]);
  assert.deepEqual(ignoredConfig(root,{babel:true}),[metro]);
});

test('configurations in other places are found',t=>{
  const {base,root} = project(t,{'app/package.json':'{"babel":{"plugins":["a"]}}','metro.config.cjs':'module.exports={}'});
  assert.deepEqual(ignoredConfig(root),['"babel" in package.json is not used. Pass --babel to run it.',
    path.join(base,'metro.config.cjs')+' is not used. Rattlepack reads its settings from rattlepack.json.']);
});

test('NativeWind needs no Metro configuration, but what else is there is reported',t=>{
  const metro = (options,change='')=>`const { getDefaultConfig } = require("expo/metro-config");
const { withNativeWind } = require('nativewind/metro');

const config = getDefaultConfig(__dirname)
${change}
module.exports = withNativeWind(config, ${options})
`;
  const check = text=>ignoredConfig(project(t,{'app/metro.config.js':text}).root).length;
  assert.equal(check(metro("{ input: './global.css' }")),0);
  assert.equal(check(metro("{ input: './global.css', inlineRem: 16 }")),1);
  assert.equal(check(metro("{ input: './global.css' }",'config.resolver.sourceExts.push("mjs");')),1);
});

test('each package outside the watched folders is reported once',t=>{
  const {base,root} = project(t,{'packages/ui/package.json':'{}'});
  const check = unwatched([root]);
  const at = (...names)=>path.join(base,...names);
  const files = [at('app/index.js'),at('packages/ui/src/a.js'),at('packages/ui/b.js'),
    at('node_modules/lib/index.js'),'\0rattle:empty'];
  const found = check(files);
  assert.equal(found.length,1);
  assert.ok(found[0].startsWith(at('packages/ui')+' is outside the watched folders'));
  assert.deepEqual(check(files),[]);
  assert.deepEqual(unwatched([root,at('packages')])(files),[]);
});

test('the bundle command warns on stderr and still builds',{timeout:30000},async t=>{
  const {base,root} = project(t,{
    'app/index.js':'globalThis.answer=require("../packages/ui");',
    'app/babel.config.js':'module.exports={plugins:["a"]}',
    'packages/ui/package.json':'{}','packages/ui/index.js':'module.exports=1;'});
  const args = [cli,'--root',root,'--out',path.join(base,'out.js')];
  const env = {...process.env,RATTLEPACK_CACHE_DIR:path.join(base,'cache')};
  const once = spawnSync(process.execPath,args,{encoding:'utf8',env});
  assert.equal(once.status,0,once.stderr);
  assert.equal(once.stderr,'[Rattlepack] babel.config.js is not used. Pass --babel to run it.\n');
  JSON.parse(once.stdout);

  const child = spawn(process.execPath,[...args,'--watch'],{env});
  let stderr = '';
  child.stderr.on('data',data=>{stderr += data;});
  try { await new Promise((resolve,reject)=>{child.stdout.once('data',resolve);child.once('exit',()=>reject(Error(stderr)));}); }
  finally { child.kill('SIGTERM'); }
  await new Promise(resolve=>child.once('close',resolve));
  assert.match(stderr,/packages\/ui is outside the watched folders/);
});
