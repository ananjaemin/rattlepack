'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {createRequire} = require('node:module');
const {bundle} = require('../bundle/index.cjs');
const {bytecode} = require('../bundle/hermes.cjs');
const {checkRegistration} = require('../scripts/check-registration.cjs');

function verify(code,platform) {
  const ctx = checkRegistration(code,platform,'RocketChatRN');
  assert.equal(ctx._WORKLETS_BUNDLE_MODE_ENABLED,true);
  // RNGestureHandler's isStateChangeEvent, looked up by its native worklet hash.
  const hash = 10372808092507;
  const predicate = ctx.__r(hash).default;
  assert.equal(predicate.__workletHash,hash);
  assert.equal(predicate({}),false);
  assert.equal(predicate({oldState:0}),true);
}

async function measure(root,dir) {
  const app = createRequire(path.join(root,'package.json'));
  process.chdir(root);
  const report = {project:'Rocket.Chat.ReactNative',revision:'69a5449809c7211b8b4aca1c471413484a28454e',
    node:process.version,rn:app('react-native/package.json').version,
    metro:app('metro/package.json').version,hermes:app('hermes-compiler/package.json').version,
    worklets:app('react-native-worklets/package.json').version,platforms:{}};
  for (const platform of ['ios','android']) {
    const out = path.join(dir,platform+'.js');
    const hbc = out+'.hbc';
    const guard = require.resolve('../scripts/no-metro.cjs');
    const stdout = execFileSync(process.execPath,[require.resolve('../bundle/cli.cjs'),'index.js',
      '--root',root,'--platform',platform,'--workers','3','--worklets','--polyfill','expo/virtual/streams.js',
      '--out',out,'--assets',out+'-assets','--hbc',hbc,'--hbc-compact'],
      {env:{...process.env,NODE_OPTIONS:'--require='+JSON.stringify(guard)},encoding:'utf8',stdio:['ignore','pipe','inherit']});
    const {modules,bytes} = JSON.parse(stdout.trim().split('\n').at(-1));
    const code = fs.readFileSync(out,'utf8');
    verify(code,platform);
    const standalone = {modules,bytes,hbc:bytecode(root,code).data.length,compact:fs.statSync(hbc).size};
    const options = {root,platform,workers:3,engine:'metro',assets:true};
    const reference = await bundle({...options,reference:true});
    const compat = await bundle(options);
    assert.ok(compat.code===reference.code,'Compatibility output differs from Metro');
    verify(compat.code,platform);
    const metro = {modules:compat.modules,bytes:Buffer.byteLength(reference.code),
      hbc:bytecode(root,reference.code).data.length,
      compact:bytecode(root,reference.code,{compact:true}).data.length};
    report.platforms[platform] = {metro,standalone};
  }
  console.log(JSON.stringify(report,null,2));
}
module.exports = {verify};
if (require.main===module) measure(fs.realpathSync(process.argv[2]),fs.realpathSync(process.argv[3]))
  .catch(error=>{console.error(error);process.exitCode=1;});
