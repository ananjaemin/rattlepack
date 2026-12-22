'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {spawnSync} = require('node:child_process');
const {decode} = require('@jridgewell/sourcemap-codec');
const [bundle,start] = require('../commands.cjs');

function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp commands-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write = (name,text)=>{
    fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
    fs.writeFileSync(path.join(root,name),text);
  };
  write('package.json','{"private":true}');
  write('index.js','if (__DEV__) { require("./devtools"); }\nimport lib from "lib";\nglobalThis.answer=lib();\n');
  write('devtools.js','globalThis.devtools=true;');
  write('node_modules/lib/package.json','{"main":"index.js"}');
  write('node_modules/lib/index.js',
    'if (process.env.NODE_ENV === "production") {\n  module.exports = require("./prod.js");\n} else {\n  module.exports = require("./dev.js");\n}\n');
  // Published packages often ship a map to sources that are not installed.
  write('node_modules/lib/prod.js','// built\nmodule.exports = function answer() { return 42; };\n//# sourceMappingURL=prod.js.map\n');
  write('node_modules/lib/prod.js.map',JSON.stringify({version:3,sources:['../src/a.ts','../src/b.ts'],names:[],mappings:'AAAA;ACAA'}));
  write('node_modules/lib/dev.js','module.exports = () => 43;\n');
  return {root,read:name=>fs.readFileSync(path.join(root,name),'utf8')};
}

// The CLI prints through inherited stdio, so keep it out of the test process.
function run(root,args,env={}) {
  return spawnSync(process.execPath,['-e',
    'require(process.argv[1])[0].func([],{root:process.argv[2]},JSON.parse(process.argv[3])).catch(e=>{console.error(e.message);process.exitCode=1})',
    require.resolve('../commands.cjs'),root,JSON.stringify(args)],
  {encoding:'utf8',env:{...process.env,RATTLEPACK_CACHE_DIR:path.join(root,'.cache'),...env}});
}

const names = command => command.options.flatMap(({name})=>name.split(', ').map(part=>part.split(' ')[0]));

test('commands accept every flag that Xcode, Gradle, run-ios and run-android pass',()=>{
  for (const flag of ['--entry-file','--platform','--dev','--reset-cache','--bundle-output','--assets-dest',
    '--sourcemap-output','--minify','--config-cmd','--asset-catalog-dest']) assert.ok(names(bundle).includes(flag),flag);
  for (const flag of ['--port','--lan','--no-interactive','--reset-cache']) assert.ok(names(start).includes(flag),flag);
  // Settings that Rattlepack would ignore must stay unknown to the CLI.
  for (const flag of ['--config','--transformer','--resolver-option'])
    assert.equal(names(bundle).includes(flag),false,flag);
});

test('a Hermes release build drops dev-only modules and maps package code to the installed file',t=>{
  const {root,read} = fixture(t);
  const args = {entryFile:path.join(root,'index.js'),platform:'ios',dev:false,minify:false,resetCache:true,
    bundleOutput:path.join(root,'out/main.js'),sourcemapOutput:path.join(root,'out/main.map')};
  const result = run(root,args,{PATH:'/usr/bin:/bin'});
  assert.equal(result.status,0,result.stderr);
  const code = read('out/main.js');
  assert.doesNotMatch(code,/devtools|=> ?43/);
  assert.match(code,/function answer\(/);
  const context = vm.createContext({});
  vm.runInContext(code,context);
  assert.equal(context.answer,42);
  const {sections} = JSON.parse(read('out/main.map'));
  const {offset,map} = sections.find(({map})=>map.sources[0].endsWith('prod.js'));
  const row = code.split('\n').findIndex(line=>line.includes('function answer'))-offset.line;
  assert.ok(decode(map.mappings)[row].some(([,source,line])=>source===0 && line===1));
  for (const section of sections) for (const segment of decode(section.map.mappings).flat())
    if (segment.length>1) assert.ok(section.map.sources[segment[1]]);
});

test('a development build keeps dev-only modules and a failed build throws',t=>{
  const {root,read} = fixture(t);
  const args = {entryFile:'index.js',bundleOutput:path.join(root,'dev.js'),dev:true};
  assert.equal(run(root,args).status,0);
  assert.match(read('dev.js'),/devtools/);
  const failed = run(root,{...args,entryFile:'missing.js'});
  assert.equal(failed.status,1);
  assert.match(failed.stderr,/rattlepack bundle failed with exit code 1/);
});

test('reset-cache transforms every module again',t=>{
  const {root} = fixture(t);
  const args = {entryFile:'index.js',bundleOutput:path.join(root,'out.js'),dev:false};
  const transformed = extra => JSON.parse(run(root,{...args,...extra}).stdout).transformed;
  const cold = transformed();
  assert.ok(cold > 0);
  assert.equal(transformed(),0);
  assert.equal(transformed({resetCache:true}),cold);
});
