'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const child = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {Worker} = require('node:worker_threads');

// Count what a build asks the resolvers.
let asked = 0;
const resolvers = [];
const {spawn} = child;
child.spawn = (file,args,options)=>{
  const resolver = spawn(file,args,options);
  if (args[0]==='observe') {
    resolvers.push(resolver);
    const {stdin} = resolver, write = stdin.write;
    stdin.write = (text,...rest)=>{ asked += text.split('\n').length-1; return write.call(stdin,text,...rest); };
  }
  return resolver;
};
const {bundle} = require('../bundle/index.cjs');
const {merge,empty} = require('../standalone/inputs.cjs');

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
const files = {
  'package.json':'{}',
  'index.js':'globalThis.r=[require("./a/one"),require("./b/two"),require("./data.json"),require("./icon.png"),require("pkg")];',
  'a/one.js':'module.exports=[1,require("../shared/x")];',
  'b/two.js':'let more; try { more=require("./maybe"); } catch {} try { require("./maybe.png"); } catch {} module.exports=[2,require("../shared/y"),more];',
  'shared/x.js':'module.exports="x";',
  'shared/y.js':'module.exports="y";',
  'data.json':'{"value":1}',
  'icon.png':pixel,
  'node_modules/pkg/package.json':'{"main":"lib.js"}',
  'node_modules/pkg/lib.js':'module.exports="lib";',
  'node_modules/pkg/other.js':'module.exports="other";',
  'node_modules/react-native/package.json':'{}',
  'node_modules/react-native/asset-registry.js':'exports.registerAsset=asset=>asset;',
  'node_modules/react-native/setup-env.js':'',
  'node_modules/@react-native/js-polyfills/package.json':'{}',
  'node_modules/@react-native/js-polyfills/console.js':'',
  'node_modules/@react-native/js-polyfills/error-guard.js':'',
};

function project(t,workers) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rebuild-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const root = path.join(base,'app'), cacheDir = path.join(base,'cache');
  const at = name=>path.join(root,name);
  const put = (name,data)=>{ fs.mkdirSync(path.dirname(at(name)),{recursive:true}); fs.writeFileSync(at(name),data); };
  for (const [name,data] of Object.entries(files)) put(name,data);
  const options = {root,entry:'index.js',dev:false,minify:false,platform:'ios',workers,sourceMap:'out.map'};
  // The cached build must give what a build from nothing gives.
  async function build() {
    // Let the change get older than the build.
    await new Promise(resolve=>setTimeout(resolve,5));
    asked = 0;
    const cached = await bundle({...options,cacheDir});
    const count = asked;
    const clean = await bundle({...options,cacheDir:false});
    assert.equal(cached.code,clean.code);
    assert.ok(cached.map.equals(clean.map),'the maps differ');
    assert.deepEqual(cached.assets,clean.assets);
    return {code:cached.code,asked:count,replay:!!cached.timings.replay,transformed:cached.transformed};
  }
  return {root,cacheDir,at,put,build};
}

for (const workers of [1,4]) test('a rebuild does only the work that the change needs, workers '+workers,async t=>{
  const {at,put,build,cacheDir} = project(t,workers);
  const replays = async why=>{ const result = await build(); assert.ok(result.replay,why); return result; };
  // The changed module is built again, and only its new requests are resolved.
  const edits = async (why,requests=0)=>{
    const result = await build();
    assert.ok(!result.replay,why);
    assert.equal(result.asked,requests,why);
    return result;
  };
  const all = (await build()).asked;
  assert.ok(all>=8);
  const resolves = async why=>{ const result = await build(); assert.ok(result.asked>=all-1,why+' asked '+result.asked); return result; };
  await replays('nothing changed');

  // a/ and b/ can have different resolvers, and each looks for one of these names.
  for (const name of ['x','y']) {
    put('shared/'+name+'.ios.js','module.exports="'+name+' for ios";');
    assert.match((await resolves('a file for the platform')).code,new RegExp(name+' for ios'));
    fs.rmSync(at('shared/'+name+'.ios.js'));
    await resolves('and its removal');
  }

  put('shared/x.js','module.exports="x2";');
  assert.equal((await edits('an edit')).transformed,1);
  await replays('nothing changed after an edit');
  fs.writeFileSync(at('.save'),'module.exports="x3";');
  fs.renameSync(at('.save'),at('shared/x.js'));
  assert.match((await edits('an edit through a temporary file')).code,/x3/);
  fs.utimesSync(at('shared/x.js'),new Date(),new Date());
  await replays('the same content');
  put('data.json','{"value":2}');
  assert.match((await edits('JSON')).code,/value:2|"value":2/);
  put('icon.png',Buffer.concat([pixel,Buffer.from('!')]));
  await edits('an image');

  put('shared/unrelated.js','');
  put('a/notes.txt','');
  fs.mkdirSync(at('a/unrelated'));
  await replays('names that nobody looked for');
  fs.rmSync(at('shared/unrelated.js'));
  await replays('one of them is gone again');
  put('.watchman-cookie-1','');
  await replays('a cookie');

  put('a/one.js','module.exports=[1,require("../shared/x"),require("../shared/z")];');
  put('shared/z.js','module.exports="z";');
  await edits('a new import of a new file',1);
  await replays('its directory now also has the new name');
  put('shared/z.ios.js','module.exports="z for ios";');
  assert.match((await resolves('a file that takes over an import')).code,/z for ios/);
  fs.rmSync(at('shared/z.ios.js'));
  assert.doesNotMatch((await resolves('and its removal')).code,/z for ios/);
  put('b/maybe.js','module.exports="found";');
  assert.match((await resolves('an optional module')).code,/found/);
  put('b/maybe@2x.png',pixel);
  assert.match((await resolves('an optional image')).code,/"maybe"/);
  put('icon@2x.png',pixel);
  await resolves('another density');
  put('icon3x.png',pixel);
  await replays('another image');

  put('node_modules/pkg/package.json','{"main":"other.js"}');
  assert.match((await resolves('a manifest')).code,/other/);
  put('a/package.json','{}');
  await resolves('a new manifest above an origin');

  // A link that leads elsewhere keeps the names.
  put('real/one.js','module.exports="first";');
  put('real/two.js','module.exports="second";');
  fs.symlinkSync(at('real/one.js'),at('shared/link.js'));
  put('a/one.js','module.exports=[1,require("../shared/link")];');
  assert.match((await edits('a link',1)).code,/first/);
  fs.rmSync(at('shared/link.js'));
  fs.symlinkSync(at('real/two.js'),at('shared/link.js'));
  assert.match((await resolves('a link to another file')).code,/second/);

  // A damaged cache is a missing one.
  const [name] = fs.readdirSync(cacheDir);
  const file = path.join(cacheDir,name), data = fs.readFileSync(file);
  for (const place of [8,40,data.length>>1,data.length-1]) {
    const broken = Buffer.from(data);
    broken[place] ^= 1;
    fs.writeFileSync(file,broken);
    assert.ok((await resolves('a damaged cache')).transformed>5);
  }
  for (const size of [0,3,100,data.length-1]) {
    fs.writeFileSync(file,data.subarray(0,size));
    assert.ok((await resolves('a cut cache')).transformed>5);
  }
  await replays('a new cache');
});

test('a missing import fails until the file exists',async t=>{
  const {at,put,build} = project(t,2);
  await build();
  put('a/one.js','require("../shared/late");');
  await assert.rejects(build(),/shared\/late/);
  await assert.rejects(build(),/shared\/late/);
  put('shared/late.js','module.exports="late";');
  assert.match((await build()).code,/late/);
  fs.rmSync(at('shared/late.js'));
  await assert.rejects(build(),/shared\/late/);
});

test('a failed build leaves no resolver behind',async t=>{
  const {put,build} = project(t,4);
  // The build fails while a worker still compiles a file with the first request
  // from its directory. Stop the workers late, so that its answer still arrives.
  const {terminate} = Worker.prototype;
  t.mock.method(Worker.prototype,'terminate',async function() {
    await new Promise(resolve=>setTimeout(resolve,1000));
    return terminate.call(this);
  });
  put('index.js','require("./broken");require("./slow/a");');
  put('broken.js','let = ;');
  put('slow/a.js','require("./b");'+'globalThis.n=(globalThis.n??0)+1;\n'.repeat(20000));
  put('slow/b.js','');
  await assert.rejects(build(),/broken/);
  const left = resolvers.filter(({exitCode,signalCode})=>exitCode===null && signalCode===null);
  for (const resolver of left) resolver.kill();
  assert.equal(left.length,0);
});

test('several resolvers can look for different names in one directory',()=>{
  assert.equal(merge('x/5','x/5'),'x/5');
  assert.equal(merge('x/5','y/7'),'x/5/y/7');
  assert.equal(merge('/9/x/5','x/5/y/1'),'/9/x/5/y/1');
  assert.equal(merge('x/5/3/7','3/7/x/5'),'x/5/3/7');
  assert.equal(merge('/9/3/7','/9/4/1'),'/9/3/7/4/1');
  assert.equal(merge('x/5','x/6'),null);
  assert.ok(empty('x/1/y/1'));
  assert.ok(!empty('x/1/y/7'));
});
