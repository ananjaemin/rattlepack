'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {parse} = require('../native.cjs');
const plugin = require('../app.plugin.js');

function folder(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-native-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}

test('the flags of Xcode and Gradle are read, and others are refused',()=>{
  // React Native's Xcode script passes these.
  assert.deepEqual(parse(['export:embed','--entry-file','/app/a b.js','--platform','ios','--dev','false','--reset-cache',
    '--bundle-output','main.jsbundle','--assets-dest','out','--minify','false','--config-cmd',"'node' cli.js config"]),
  {entryFile:'/app/a b.js',platform:'ios',dev:false,resetCache:true,bundleOutput:'main.jsbundle',assetsDest:'out',
    minify:false,configCmd:"'node' cli.js config"});
  assert.deepEqual(parse(['bundle','--dev','--minify=false','--polyfill','a','--polyfill=b=c']),
    {dev:true,minify:false,polyfill:['a','b=c']});
  // And its Gradle plugin these.
  assert.deepEqual(parse(['export:embed','--platform','android','--dev','false','--reset-cache','--entry-file','../../index.js',
    '--bundle-output','index.android.bundle','--assets-dest','res','--sourcemap-output','index.android.bundle.packager.map',
    '--minify','true','--verbose']),
  {platform:'android',dev:false,resetCache:true,entryFile:'../../index.js',bundleOutput:'index.android.bundle',
    assetsDest:'res',sourcemapOutput:'index.android.bundle.packager.map',minify:true,verbose:true});
  assert.throws(()=>parse(['export:embed','--bytecode']),/^Error: Unsupported flag: --bytecode$/);
  assert.throws(()=>parse(['export:embed','--reset-cache=no']),/^Error: Unsupported flag: no$/);
  assert.throws(()=>parse(['bundle','--platform']),/^Error: Expected a value after --platform$/);
  assert.throws(()=>parse(['start']),/^Error: Expected export:embed or bundle, got start$/);
});

test('the script bundles the app it runs in, and a failure stops the build',t=>{
  const root = folder(t);
  fs.writeFileSync(path.join(root,'package.json'),'{}');
  fs.writeFileSync(path.join(root,'index.js'),'globalThis.release = !__DEV__;');
  const run = (...flags)=>spawnSync(process.execPath,[require.resolve('../native.cjs'),'export:embed','--platform','android',
    '--dev','false','--bundle-output',path.join(root,'out.js'),...flags],
  {cwd:root,encoding:'utf8',env:{...process.env,PATH:'/usr/bin:/bin',RATTLEPACK_CACHE_DIR:path.join(root,'.cache')}});
  const built = run('--entry-file','index.js');
  assert.equal(built.status,0,built.stderr);
  assert.match(fs.readFileSync(path.join(root,'out.js'),'utf8'),/release/);
  const failed = run('--entry-file','index.js','--eager');
  assert.equal(failed.status,1);
  assert.match(failed.stderr,/^error: Unsupported flag: --eager$/m);
});

test('the config plugin points both native projects at the script, once',t=>{
  const root = folder(t);
  const app = path.join(root,'apps/mobile');
  const write = (file,text)=>{
    fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});
    fs.writeFileSync(path.join(root,file),text);
  };
  write('apps/mobile/package.json','{}');
  write('apps/mobile/ios/.xcode.env','export NODE_BINARY=$(command -v node)');
  write('apps/mobile/node_modules/expo/config-plugins.js',`
    exports.withAppBuildGradle=(config,mod)=>({...config,gradle:mod});
    exports.withDangerousMod=(config,[platform,mod])=>({...config,[platform]:mod});`);
  const gradle = 'react {\n    cliFile = new File(["node", "--print"].execute(null, rootDir).text.trim())\n    bundleCommand = "export:embed"\n}\n';
  const apply = contents=>{
    const config = plugin({_internal:{projectRoot:app}});
    const run = (mod,platform)=>mod({modResults:{language:'groovy',contents},
      modRequest:{projectRoot:app,platformProjectRoot:path.join(app,platform)}});
    run(config.ios,'ios');
    return run(config.gradle,'android').modResults.contents;
  };
  assert.throws(()=>apply(gradle),/Cannot find node_modules\/rattlepack/);
  // Installed at the root of a monorepo.
  write('node_modules/rattlepack/native.cjs','');
  const changed = apply(gradle);
  assert.equal(changed,gradle.replace(/cliFile = .*/,'cliFile = file("../../../../node_modules/rattlepack/native.cjs")'));
  assert.equal(apply(changed),changed);
  assert.equal(fs.readFileSync(path.join(app,'ios/.xcode.env'),'utf8'),'export NODE_BINARY=$(command -v node)\n'+
    '# Bundle with Rattlepack.\nexport CLI_PATH="$PROJECT_DIR/../../../node_modules/rattlepack/native.cjs"\n');
  assert.throws(()=>apply('react {}'),/Expected a cliFile setting/);
});
