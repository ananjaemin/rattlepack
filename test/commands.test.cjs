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

// Runs a CLI that loads the commands with `argv` and then does `then`. Returns how
// each process of ours started and ended.
function cli(root,argv,then,env={}) {
  fs.writeFileSync(path.join(root,'cli.js'),`
    const processes = require('node:child_process'), {spawn} = processes, started = [];
    processes.spawn = (file,args,options)=>{
      const child = spawn(file,args,options), entry = {args,child};
      child.on('exit',(code,signal)=>Object.assign(entry,{code,signal}));
      started.push(entry);
      return child;
    };
    const [bundle] = require(${JSON.stringify(require.resolve('../commands.cjs'))});
    const args = {entryFile:'index.js',bundleOutput:'out.js',dev:false};
    const build = ()=>bundle.func([],{root:process.cwd()},args);
    const pause = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    (async()=>{ ${then} })().catch(error=>{console.error(error.message);process.exitCode=1})
      .finally(()=>process.on('exit',()=>console.log('\\n'+JSON.stringify(started.map(({args,code,signal})=>({args,code,signal}))))));`);
  const result = spawnSync(process.execPath,['cli.js',...argv],{cwd:root,encoding:'utf8',timeout:20000,
    env:{...process.env,RATTLEPACK_CACHE_DIR:path.join(root,'.cache'),...env}});
  assert.equal(result.error,undefined);
  return {...result,started:JSON.parse(result.stdout.trim().split('\n').at(-1))};
}

test('the build starts while the CLI loads, and writes the same bundle',t=>{
  const {root,read} = fixture(t);
  const usual = cli(root,['config'],'await build();');
  assert.equal(usual.started.length,1);
  assert.equal(usual.started[0].args[1],'index.js');
  const code = read('out.js');
  for (const reset of [true,false]) {
    fs.rmSync(path.join(root,'out.js'));
    const {started,stdout} = cli(root,['bundle','--max-workers','2'],'args.resetCache='+reset+'; await build();');
    assert.deepEqual(started,[{args:['bundle','--ahead','2'],code:0,signal:null}]);
    assert.equal(read('out.js'),code);
    // The cache of the other way to start is good for this one.
    assert.equal(JSON.parse(stdout.split('\n')[0]).transformed===0,!reset);
  }
  const failed = cli(root,['bundle'],"args.entryFile='missing.js'; await build();");
  assert.deepEqual([failed.status,failed.started.length,failed.started[0].code],[1,1,1]);
});

test('a process that started early is not used for something else',t=>{
  const {root,read} = fixture(t);
  const replaced = then => {
    const {status,started,stderr} = cli(root,['bundle'],then+' await build();');
    assert.equal(status,0,stderr);
    assert.deepEqual(started.map(({args})=>args[1]),['--ahead','index.js']);
    assert.match(read('out.js'),/answer/);
  };
  replaced("process.env.CHANGED='1';");
  replaced("started[0].child.kill(); await pause(200);");
  // Nothing was asked of it, so it ends with the CLI.
  const {status,started} = cli(root,['bundle'],'');
  assert.deepEqual([status,started.length],[0,1]);
  for (const argv of [['bundle','--help'],['start','-h'],['config'],[]]) assert.deepEqual(cli(root,argv,'').started,[]);
});

test('a process that started early ends when the CLI is gone',async t=>{
  const {root} = fixture(t);
  cli(root,['bundle'],"require('fs').writeFileSync('pid',String(started[0].child.pid)); await pause(500);");
  const pid = Number(fs.readFileSync(path.join(root,'pid'),'utf8'));
  const alive = ()=>{ try { return process.kill(pid,0); } catch { return false; } };
  for (let i = 0; i<100 && alive(); i++) await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(alive(),false);
});

test('the command also works when Node runs it, as Yarn 4 does',()=>{
  const cli = path.join(__dirname,'../rattlepack');
  for (const args of [['--version'],['--help'],['bundle','a b.js']]) {
    const [bash,node] = [[cli,args],[process.execPath,[cli,...args]]].map(([file,list])=>{
      const {status,stdout,stderr} = spawnSync(file,list,{encoding:'utf8'});
      return {status,stdout,stderr};
    });
    assert.deepEqual(node,bash);
    assert.equal(node.status,args[0]==='bundle' ? 1 : 0);
  }
});
