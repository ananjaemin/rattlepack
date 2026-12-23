'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {decode,encode} = require('@jridgewell/sourcemap-codec');
const {bytecode} = require('../bundle/hermes.cjs');
const {compose} = require('../bundle/compose.cjs');

// A compiler that counts its runs and answers with its arguments.
function fixture(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-hbc-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const write = (name,text,mode)=>{
    const file = path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text,{mode});
    return file;
  };
  write('package.json','{}');
  for (const name of ['react-native','hermes-compiler']) write(`node_modules/${name}/package.json`,JSON.stringify({name}));
  const compiler = 'node_modules/hermes-compiler/hermesc/osx-bin/hermesc';
  const install = version=>write(compiler,`#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2), out = args[args.indexOf('-out')+1];
fs.appendFileSync(${JSON.stringify(path.join(root,'runs'))},'x');
const head = Buffer.alloc(8);
head.writeBigUInt64LE(0x1f1903c103bc1fc6n);
fs.writeFileSync(out,Buffer.concat([head,Buffer.from('${version} '+args.filter(arg=>arg.startsWith('-')).join(' ')+fs.readFileSync(args.at(-1)))]));
if (args.includes('-output-source-map')) fs.writeFileSync(out+'.map','{"map":"한글"}');
`,0o755);
  install('one');
  const cacheDir = path.join(root,'cache');
  return {install,cacheDir,
    build:(code,options)=>bytecode(root,code,{cacheDir,...options}),
    runs:()=>fs.readFileSync(path.join(root,'runs'),'utf8').length};
}

test('bytecode is reused only for the same code, options and compiler',t=>{
  const {install,cacheDir,build,runs} = fixture(t);
  const first = build('a');
  assert.equal(first.cached,false);
  assert.deepEqual(build('a'),{...first,cached:true});
  assert.equal(runs(),1);
  const mapped = build('a',{map:true});
  assert.equal(mapped.map,'{"map":"한글"}');
  assert.deepEqual(build('a',{map:true}),{...mapped,cached:true});
  assert.match(build('a',{compact:true}).data.toString(),/-g0/);
  assert.equal(runs(),3);
  // Another platform does not push out this one.
  build('a',{platform:'android'});
  assert.equal(build('a').cached,true);
  assert.equal(build('b').cached,false);
  // The last build replaced the one before.
  assert.equal(build('a').cached,false);
  assert.equal(build('a',{reset:true}).cached,false);
  assert.equal(fs.readdirSync(cacheDir).length,4);
  install('two');
  const next = build('a');
  assert.equal(next.cached,false);
  assert.match(next.data.toString(),/two/);
});

test('damaged bytecode in the cache is compiled again',t=>{
  const {cacheDir,build} = fixture(t);
  const expected = build('a',{map:true});
  const [name] = fs.readdirSync(cacheDir), file = path.join(cacheDir,name), good = fs.readFileSync(file);
  for (let at=0;at<good.length;at+=7) {
    const bad = Buffer.from(good);
    bad[at] ^= 1;
    fs.writeFileSync(file,bad);
    assert.deepEqual(build('a',{map:true}),expected);
  }
  for (const size of [0,10,64,70,good.length-1]) {
    fs.writeFileSync(file,good.subarray(0,size));
    assert.deepEqual(build('a',{map:true}),expected);
  }
});

test('a bytecode map leads to the sources through the section of each module',()=>{
  const map = (name,mappings,names=[])=>({version:3,sources:[name],sourcesContent:['// '+name],names,mappings:encode(mappings)});
  const bundle = {version:3,sections:[
    {offset:{line:2,column:0},map:map('a.js',[[[0,0,0,0],[8,0,4,2,0]],[],[[3,0,9,1]]],['open'])},
    {offset:{line:6,column:0},map:map('b.js',[[[2,0,1,1]]])},
  ]};
  const compiled = {version:3,sources:['main.js'],names:[],x_hermes_function_offsets:{0:[0,40]},mappings:encode([[
    [0,0,0,5],     // The prelude has no source.
    [4,0,2,7],     // Before the second segment of the line.
    [6,0,2,8],     // Exactly at it.
    [9,0,3,0],     // A line without segments.
    [12,0,4,50],
    [15,0,2,8],    // Not the last segment of this offset.
    [15,0,6,1],    // Before the first segment.
    [20,0,6,2],
    [24,0,7,0],    // After the last module.
    [30],
  ]])};
  const result = JSON.parse(compose(JSON.stringify(bundle),JSON.stringify(compiled)));
  assert.deepEqual(decode(result.mappings),[[[0],[4,0,0,0],[6,0,4,2,0],[9],[12,0,9,1],[15],[20,1,1,1],[24],[30]]]);
  assert.deepEqual(result.sources,['a.js','b.js']);
  assert.deepEqual(result.sourcesContent,['// a.js','// b.js']);
  assert.deepEqual(result.names,['open']);
  assert.deepEqual(result.x_hermes_function_offsets,{0:[0,40]});
  // Metro's map has no sections.
  const flat = JSON.stringify({...bundle.sections[0].map,mappings:';;'+bundle.sections[0].map.mappings});
  assert.deepEqual(decode(JSON.parse(compose(flat,JSON.stringify(compiled))).mappings)[0].slice(0,5),
    [[0],[4,0,0,0],[6,0,4,2,0],[9],[12,0,9,1]]);
});
