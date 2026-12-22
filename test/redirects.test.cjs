'use strict';
const {after,test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync,spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {decode} = require('@jridgewell/sourcemap-codec');
const metro = require('metro-resolver');
const {bundle,createBundler} = require('../bundle/index.cjs');
const {buildGraph} = require('../graph/index.cjs');
const {createSession} = require('../graph/incremental.cjs');
const {separate,TAG} = require('../standalone/dual.cjs');

const binary = path.join(__dirname,'../.darwin/rattlepack');
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'redirects-')));
after(()=>fs.rmSync(base,{recursive:true,force:true}));

let projects = 0;
function project(files) {
  const root = path.join(base,'p'+projects++);
  function put(file,data) {
    const target = path.join(root,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,typeof data==='string' ? data : JSON.stringify(data));
  }
  put('package.json',{});
  for (const [file,data] of Object.entries(files)) put(file,data);
  return {root,put,options:{root,cacheDir:false,workers:1}};
}

function run(code) {
  const ctx = {};
  vm.runInNewContext(code,ctx);
  return ctx.answer && JSON.parse(JSON.stringify(ctx.answer));
}

const readPackage = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : null;
// The defaults of metro-config, which are stricter than metro-resolver's own.
function upstream(originModulePath,request,platform,isESMImport) {
  const context = {
    originModulePath,isESMImport,
    sourceExts:['js','jsx','json','ts','tsx'],
    mainFields:['react-native','browser','main'],
    preferNativePlatform:true,
    unstable_enablePackageExports:true,
    unstable_applyBrowserSpecAfterExports:true,
    unstable_resolveExportsFromPackageRoot:true,
    unstable_conditionNames:['react-native'],
    unstable_conditionsByPlatform:{},
    unstable_logWarning() {},
    nodeModulesPaths:[],
    assetExts:new Set(),
    getPackage:readPackage,
    getPackageForModule(file) {
      for (let dir=file; dir!=='/' && path.basename(dir)!=='node_modules'; dir=path.dirname(dir)) {
        const packageJson = readPackage(path.join(dir,'package.json'));
        if (packageJson) return {rootPath:dir,packageJson,packageRelativePath:path.relative(dir,file)};
      }
      return null;
    },
    fileSystemLookup(file) {
      const stat = fs.statSync(file,{throwIfNoEntry:false});
      if (!stat) return {exists:false};
      return {exists:true,type:stat.isDirectory() ? 'd' : 'f',realPath:fs.realpathSync(file)};
    },
  };
  try {
    const result = metro.resolve(context,request,platform);
    return result.type==='empty' ? '\0rattle:empty' : result.filePath;
  } catch (error) {
    if (error instanceof TypeError || error instanceof ReferenceError) throw error;
    return '';
  }
}

function compare(rows) {
  const list = path.join(base,'requests.tsv');
  fs.writeFileSync(list,rows.map(row=>row.join('\t')).join('\n')+'\n');
  const actual = execFileSync(binary,['batch',list],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).split('\n');
  const expected = rows.map(([origin,request,platform,mode])=>upstream(origin,request,platform,mode==='import'));
  for (let i=0; i<rows.length; i++) assert.equal(actual[i],expected[i],rows[i].join(' '));
  return expected;
}

test('package maps match metro-resolver across generated manifests',()=>{
  let seed = 7;
  const random = ()=>{ seed = (seed*1103515245+12345) & 0x7fffffff; return seed/0x7fffffff; };
  const pick = list=>list[Math.floor(random()*list.length)];
  const maybe = chance=>random()<chance;
  const sources = ['index.js','a.js','a.ios.js','b.js','b.native.js','c.json','lib/a.js','lib/index.js',
    'lib/deep/x.js','d/index.ios.js','e.ts','sub/index.js','sub/m.js'];
  const keys = ['./a','./a.js','./b.js','./b','./c','./lib','./lib/a','./lib/a.js','./lib/index.js','./d',
    './a.ios.js','./z','./e.ts','./sub','./sub/m.js','./index.js','index','a.js','other','other/a',
    'other/a.js','fs','fs/promises','pkg','@s/q','@s/q/a'];
  const values = [false,false,'./a.js','./b','a.js','./c.json','./lib','./missing','other','other/b','fs',
    '@s/q','./d',null,'./e'];
  const requests = ['./a','./a.js','./b','./c','./lib','./lib/','./lib/a','./d','./e','./z','./sub','../a',
    '..','.','other','other/a','other/b.js','other/lib','other/lib/','other/sub/m','other/z','@s/q',
    '@s/q/a','fs','fs/promises','pkg','pkg/a','other/d'];
  const map = ()=>Object.fromEntries(Array.from({length:1+Math.floor(random()*4)},()=>[pick(keys),pick(values)]));
  function manifest(name) {
    const data = {name};
    for (const field of ['react-native','browser'])
      if (maybe(.6)) data[field] = maybe(.8) ? map() : pick(['./a','./b.js','lib']);
    if (maybe(.6)) data.main = pick(['./a','a.js','./b.js','lib','./lib/','index','c']);
    if (maybe(.3)) data.exports = pick([{'.':'./a.js','./*':'./*.js'},'./e.ts',
      {'.':'./b.js','./a':'./lib/a.js','./lib/*':'./lib/*'},{'./a':'./missing.js','.':'./index.js'}]);
    return data;
  }
  const rows = [];
  for (let i=0; i<40; i++) {
    const files = {'package.json':maybe(.3) ? manifest('app') : {name:'app'}};
    for (const name of ['','pkg','other','@s/q']) {
      const dir = name && 'node_modules/'+name+'/';
      for (const file of sources) if (maybe(.7)) files[dir+file] = '';
      if (name && maybe(.95)) files[dir+'package.json'] = manifest(name);
      if (maybe(.15)) files[dir+'sub/package.json'] = manifest(name+'-sub');
    }
    const {root} = project(files);
    for (let j=0; j<30; j++) rows.push([
      path.join(root,pick(['','node_modules/pkg','node_modules/other']),pick(['index.js','lib/a.js','sub/m.js'])),
      pick(requests),pick(['ios','android']),pick(['import','require']),
    ]);
  }
  const expected = compare(rows);
  // Make sure that the generator still reaches both interesting outcomes.
  assert(expected.filter(file=>file.startsWith('\0')).length>5);
  assert(expected.filter(file=>file.startsWith('/')).length>300);
});

test('resolve reports a disabled module as an empty line',()=>{
  const {root} = project({'package.json':{browser:{fs:false}},'index.js':''});
  const result = spawnSync(binary,['resolve','fs','--from',path.join(root,'index.js'),'--platform','ios'],{encoding:'utf8'});
  assert.equal(result.status,0);
  assert.equal(result.stdout,'\n');
  assert.match(result.stderr,/disabled/);
});

const disabled = {
  'index.js':'globalThis.answer=require("pkg")',
  'node_modules/pkg/package.json':{main:'./main.js',browser:{fs:false,'./node.js':false,helper:'./shim.js',
    './main.js':'./web.js','./old.js':'./new.js',old:'other'}},
  'node_modules/pkg/main.js':'throw Error("main was not redirected")',
  'node_modules/pkg/web.js':`module.exports=[require("fs"),require("./node"),require("helper"),require("./old"),require("old"),
    require("fs")===require("./node.js")]`,
  'node_modules/pkg/node.js':'throw Error("disabled")',
  'node_modules/pkg/old.js':'throw Error("not redirected")',
  'node_modules/pkg/new.js':'module.exports="new"',
  'node_modules/pkg/shim.js':'module.exports="shim"',
  'node_modules/helper/index.js':'throw Error("not redirected")',
  'node_modules/other/index.js':'module.exports="other"',
};

for (const minify of [false,true]) {
  test(`bundles follow package maps with minify ${minify}`,async()=>{
    const {options} = project(disabled);
    const result = await bundle({...options,minify,dev:!minify});
    assert.deepEqual(run(result.code),[{},{},'shim','new','other',true]);
  });
}

test('disk cache replays a bundle with a disabled module',async()=>{
  const {root,options} = project(disabled);
  const settings = {...options,cacheDir:path.join(root,'.cache')};
  const first = await bundle(settings);
  assert.equal((await bundle(settings)).code,first.code);
});

test('watch builds and graph sessions follow edits to a package map',async()=>{
  const {root,put,options} = project(disabled);
  const manifest = map=>put('node_modules/pkg/package.json',{main:'./web.js',browser:{fs:false,helper:'./shim.js',...map}});
  put('node_modules/pkg/node.js','module.exports="node"');
  put('node_modules/pkg/old.js','module.exports="old"');
  put('node_modules/pkg/web.js','module.exports=[require("fs"),require("./node"),require("./old")]');
  manifest({'./node.js':false});
  const entry = path.join(root,'index.js');
  const build = createBundler(root);
  const session = createSession(entry,{workers:1});
  try {
    assert.deepEqual(run((await build(options)).code),[{},{},'old']);
    assert((await session.build()).modules.some(mod=>mod.path==='\0rattle:empty'));
    manifest({'./old.js':false});
    assert.deepEqual(run((await build(options)).code),[{},'node',{}]);
    const next = await session.build();
    assert.deepEqual(next.modules.map(mod=>mod.path),(await buildGraph(entry,{workers:1})).modules.map(mod=>mod.path));
  } finally {
    await session.close();
  }
});

const dual = {
  'node_modules/dual/package.json':{exports:{'.':{import:'./esm.js',require:'./cjs.js'}}},
  'node_modules/dual/esm.js':'export default "import";export const named="import";',
  'node_modules/dual/cjs.js':'module.exports="require"',
};
const mixed = 'import value from "dual";\nexport {named} from "dual";\nglobalThis.answer=[value,require("dual"),exports.named];\n';

for (const [name,file,source] of [
  ['app','index.js',mixed],
  ['TypeScript','index.ts','import type {T} from "dual";\n'+mixed.replace('[value,','[value as T,')],
  ['Flow','index.js','// @flow\nimport type {T} from "dual";\n'+mixed.replace('value,','(value: T),')],
  ['vendor','node_modules/lib/index.js',mixed],
  ['import equals','index.ts','import value from "dual";\nimport other = require("dual");\nglobalThis.answer=[value,other,"import"];'],
]) for (const minify of [false,true]) {
  test(`${name} modules can import and require one package with minify ${minify}`,async()=>{
    const {options} = project({...dual,...(file.startsWith('node_modules') && {'index.js':'require("lib")'}),[file]:source});
    const {code} = await bundle({...options,minify,dev:!minify,entry:path.basename(file)==='index.ts' ? 'index.ts' : 'index.js'});
    assert.deepEqual(run(code),['import','require','import']);
    if (minify) assert(!code.includes(TAG));
  });
}

test('dynamic import and require of one package stay separate',async()=>{
  const {options} = project({...dual,
    'index.js':'globalThis.answer=[require("dual")];globalThis.done=import(`dual`).then(m=>globalThis.answer.push(m.default))'});
  for (const minify of [false,true]) {
    const {code} = await bundle({...options,minify,dev:!minify});
    const ctx = {};
    vm.runInNewContext(code,ctx);
    await ctx.done;
    assert.deepEqual([...ctx.answer],['require','import']);
  }
});

test('separating a package keeps source columns',()=>{
  const source = 'import a from "dual";import b from "dual";use(a,b,require("dual"));\n';
  const result = separate(source,'index.js');
  assert.equal(result.source.split(TAG).length,3);
  const at = text=>result.source.indexOf(text);
  const {encode} = require('@jridgewell/sourcemap-codec');
  const map = {mappings:encode([[[0,0,0,0],[1,0,0,at('import b')],[2,0,0,at('use')],[3,0,0,at('require')]]])};
  assert.deepEqual(decode(result.restore(map).mappings)[0].map(segment=>segment[3]),
    [0,source.indexOf('import b'),source.indexOf('use'),source.indexOf('require')]);
});

test('source maps show the original text of a separated module',async()=>{
  const {root,options} = project({...dual,'index.js':mixed});
  const result = await bundle({...options,sourceMap:path.join(root,'out.js.map')});
  assert(!result.map.includes(TAG));
  const sections = JSON.parse(result.map).sections;
  const section = sections.find(item=>item.map.sources[0]==='index.js');
  assert.equal(section.map.sourcesContent[0],mixed);
  const lines = mixed.split('\n');
  for (const line of decode(section.map.mappings)) for (const segment of line)
    if (segment.length>1) assert(segment[3]<=lines[segment[2]].length);
});
