'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {compile} = require('../transform/engine.cjs');
const {transformVendor} = require('../standalone/vendor.cjs');
const {esm} = require('../standalone/esm.cjs');
const {prelude} = require('../standalone/runtime.cjs');

// Hermes hoists let and const to the function unless block scoping is enabled,
// which neither hermesc nor React Native does. Reproduce that with var.
const asHermes = code=>code.replace(/\b(?:let|const)\b/g,'var');

const source = `const seen=[];
  for (const key of [1,2,3]) seen.push(()=>key);
  for (let i=0;i<3;i++) seen.push(()=>i);
  for (const key in {a:1,b:2}) seen.push(()=>key);
  let n=0; while (n<2) { const copy=n++; seen.push(()=>copy); }
  for (const i of [0,1,2]) { let mark; if (i===1) mark='x'; seen.push(()=>mark); }
  const values=seen.map(get=>get()).join();
  export default values;`;
const expected = '1,2,3,0,1,2,a,b,0,1,,x,';

test('loop closures keep their own binding on Hermes',async()=>{
  for (const dev of [true,false]) for (const minify of [true,false]) {
    const vendor = transformVendor(source,'loop.js',{dev,minify}).code;
    const exports = {};
    vm.runInNewContext(asHermes(vendor),{exports});
    assert.equal(exports.default,expected,'vendor '+JSON.stringify({dev,minify}));

    let factory;
    const app = await compile(source,'loop.ts',{dev,minify});
    vm.runInNewContext(asHermes(app.code),{__d:value=>{factory=value;}});
    const mod = {exports:{}};
    factory({},null,null,null,mod,mod.exports,[]);
    assert.equal(mod.exports.default,expected,'app '+JSON.stringify({dev,minify}));
  }
});

test('single-pass vendor modules and barrels keep loop bindings on Hermes',()=>{
  const barrel = esm("export { default as one } from './one';\nexport { default as two } from './two';\n");
  const values = esm(source);
  assert.ok(barrel && values);
  const context = {};
  vm.runInNewContext(asHermes(prelude(false)),context);
  const add = (code,id,deps)=>vm.runInNewContext(asHermes(code.slice(0,-2)+`,${id},${JSON.stringify(deps)});`),context);
  add(barrel.code,0,[1,2,3]);
  context.__d((g,r,d,a,mod)=>{mod.exports={_:value=>value};},1,[]);
  context.__d((g,r,d,a,mod)=>{mod.exports={default:'one'};},2,[]);
  context.__d((g,r,d,a,mod)=>{mod.exports={default:'two'};},3,[]);
  add(values.code,4,[]);
  assert.equal(context.__r(0).one,'one');
  assert.equal(context.__r(0).two,'two');
  assert.equal(context.__r(4).default,expected);
});

test('async generators are lowered for Hermes',()=>{
  const {code} = transformVendor('export async function* count(){yield 1}','count.js',{dev:false,minify:false});
  assert.doesNotMatch(code,/async function\*|async \*/);
});

function fakeCodegen(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'rattlepack-codegen-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write = (name,text)=>{
    const file = path.join(dir,'lib',name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
  };
  for (const [name,parser] of [['flow','FlowParser'],['typescript','TypeScriptParser']])
    write(`parsers/${name}/parser.js`,`exports.${parser}=class{parseString(){return '${name}'}};`);
  write('generators/RNCodegen.js',`exports.generateViewConfig=({libraryName,schema})=>
    "'use strict';\\nconst {get} = require('registry');\\n"+
    "export const __INTERNAL_VIEW_CONFIG = {library:'"+libraryName+"',schema:'"+schema+"'};\\n"+
    "export const Commands = {focus(){return 'focus'}};\\nexport default get(()=>__INTERNAL_VIEW_CONFIG);";`);
  return dir;
}

test('native component specs get their view config at build time',t=>{
  const codegen = fakeCodegen(t);
  const head = `import codegenNativeComponent from 'react-native/Libraries/Utilities/codegenNativeComponent';
    import codegenNativeCommands from 'react-native/Libraries/Utilities/codegenNativeCommands';\n`;
  const specs = {
    'node_modules/box/BoxNativeComponent.ts':head+`export interface Props { onDone?: () => void }
      export const Commands = codegenNativeCommands<any>({supportedCommands:['focus']});
      export default codegenNativeComponent<Props>('Box') as HostComponent<Props>;`,
    'node_modules/box/BoxNativeComponent.js':'// @flow\n'+head+`type Props = Readonly<{onDone?: () => void}>;
      export const Commands: any = codegenNativeCommands<any>({supportedCommands:['focus']});
      export default (codegenNativeComponent<Props>('Box'): HostComponent<Props>);`,
  };
  for (const [file,text] of Object.entries(specs)) for (const minify of [true,false]) {
    const {code,sourcemap} = transformVendor(text,file,{dev:false,minify,sourcemap:true,codegen});
    const exports = {};
    vm.runInNewContext(code,{exports,require:name=>{
      if (name==='registry') return {get:config=>config()};
      if (name.startsWith('@swc/helpers/')) return require(name);
      return {default(){throw Error('Codegen did not run');}};
    }});
    assert.equal(exports.default.library,'Box');
    assert.equal(exports.default.schema,file.endsWith('.ts')?'typescript':'flow');
    assert.equal(exports.Commands.focus(),'focus');
    assert.ok(sourcemap.mappings);
  }
  assert.throws(()=>transformVendor(specs['node_modules/box/BoxNativeComponent.ts'],'BoxNativeComponent.ts',
    {dev:false,minify:false}),/Cannot find @react-native\/codegen/);
});

test('app native component specs leave the fast path',async()=>{
  assert.equal(await compile("export default codegenNativeComponent('Box');",'BoxNativeComponent.ts'),null);
});
