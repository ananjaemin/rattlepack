'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {decode} = require('@jridgewell/sourcemap-codec');
const {shortcut} = require('../standalone/shortcut.cjs');
const {reduce} = require('../standalone/babel.cjs');
const {transformVendor} = require('../standalone/vendor.cjs');

const project = {dev:false,dependency:false,workletsVersion:()=>'0.15.0'};
// The names of the plugins that run, or null for the whole configuration.
function run(keys,source,{file='/app/a.js',...more}={}) {
  const plugins = keys.map(key=>typeof key==='string' ? {key,options:{},visitor:{}} : {options:{},visitor:{},...key});
  return shortcut({plugins},source,file,{...project,...more})?.plugins.map(({key})=>key) ?? null;
}

test('only plugins that change a file run in Babel',()=>{
  const keys = ['syntax-jsx','transform-remove-console','worklets','react-forget'];
  assert.deepEqual(run(keys,'class A {}'),[]);
  assert.deepEqual(run(keys,'console.log(1)'),['syntax-jsx','transform-remove-console']);
  assert.deepEqual(run(keys,"() => { 'worklet'; }"),['syntax-jsx','worklets']);
  assert.deepEqual(run(keys,'const A = () => useState(0)'),['syntax-jsx','react-forget']);
  assert.deepEqual(run(keys,'const A = () => useState(0)',{dependency:true}),[]);
});

test('classes stay native only where the project keeps them',()=>{
  const keys = ['syntax-jsx','transform-classes','transform-parameters'];
  for (const source of ['class A {}','const A = class{}','class A<T> extends B {}']) assert.equal(run(keys,source),null,source);
  assert.deepEqual(run(keys,'a.className = "subclass"'),[]);
  assert.deepEqual(run(['syntax-jsx'],'class A {}'),[]);
});

test('anything unknown takes the whole configuration',()=>{
  assert.equal(run(['transform-classes','someone-elses-plugin'],'a()'),null);
  assert.equal(run([{key:'transform-typescript',options:{onlyRemoveTypeImports:true}}],'a()'),null);
  assert.equal(run([{key:'transform-react-jsx',options:{runtime:'classic'}}],'a()'),null);
  assert.equal(run(['proposal-decorators'],'class A {\n  @field name;\n}'),null);
  assert.deepEqual(run(['proposal-decorators'],'class A {}'),[]);
  assert.equal(shortcut({plugins:[],assumptions:{noDocumentAll:true}},'a()','/app/a.js',project),null);
});

test('code compiled with regenerator gets its runtime, if the preset asks for that',()=>{
  const compiled = 'regeneratorRuntime.mark(a)';
  const runtime = options=>[{key:'transform-runtime',options}];
  assert.deepEqual(run(runtime({helpers:true,regenerator:true}),compiled),['transform-runtime']);
  assert.deepEqual(run(runtime({}),compiled),['transform-runtime']);
  assert.deepEqual(run(runtime({regenerator:true}),'function* a() {}'),[]);
  // React Native's preset.
  assert.deepEqual(run(runtime({helpers:true,regenerator:false}),compiled),[]);
  assert.equal(run(runtime({corejs:3}),'a()'),null);
});

test('worklets of a version that was not checked are found by the package too',()=>{
  const source = "import {newHook} from 'react-native-reanimated'; newHook(() => {})";
  assert.deepEqual(run(['worklets'],source),[]);
  for (const version of ['0.16.0','1.0.0',undefined]) assert.deepEqual(run(['worklets'],source,{workletsVersion:()=>version}),['worklets']);
});

test('a worklet that moves to another file keeps the imports of a TypeScript file',()=>{
  const keys = ['syntax-typescript','transform-typescript',{key:'worklets',options:{bundleMode:true}}];
  const source = "() => { 'worklet'; }";
  assert.deepEqual(run(keys,source,{file:'/app/a.ts'}),['syntax-typescript','transform-typescript','worklets']);
  assert.deepEqual(run(keys,source),['syntax-typescript','worklets']);
  assert.deepEqual(run(keys,'a()',{file:'/app/a.ts'}),[]);
  const vendor = plain => transformVendor("import {used} from './used';\na();",'/app/a.ts',{dev:false,platform:'ios',plain:{platform:{},...plain}}).code;
  assert.match(vendor({erased:true}),/require\("\.\/used"\)/);
  assert.doesNotMatch(vendor({}),/require/);
});

function app(t,config) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-shortcut-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.writeFileSync(path.join(root,'package.json'),'{}');
  fs.mkdirSync(path.join(root,'node_modules/@babel'),{recursive:true});
  fs.symlinkSync(path.dirname(require.resolve('@babel/core/package.json')),path.join(root,'node_modules/@babel/core'));
  fs.writeFileSync(path.join(root,'babel.config.js'),config);
  return root;
}

test('the rest of the configuration keeps lines and names in the source map',t=>{
  const root = app(t,`module.exports = {plugins:[
    {name:'syntax-typescript',manipulateOptions:(_,parser)=>parser.plugins.push('typescript')},
    {name:'transform-remove-console',visitor:{ExpressionStatement(path) {
      if (path.get('expression.callee.object').isIdentifier({name:'console'})) path.remove();
    }}}]}`);
  const options = {root,dev:false,platform:'ios',sourcemap:true};
  const file = path.join(root,'a.ts');
  assert.equal(reduce('a() as number;',file,options).map,undefined);
  const source = "const before: number = 1;\nconsole.log(before);\n\nexport function later(value: number) {\n  return failing(value);\n}\n";
  const {source:rest,map,plain} = reduce(source,file,options);
  assert.doesNotMatch(rest,/console/);
  assert.match(rest,/:number/);
  const {code,sourcemap} = transformVendor(rest,file,{...options,plain,inputMap:map});
  assert.equal(sourcemap.sources.length,1);
  const lines = code.split('\n'), row = lines.findIndex(line=>line.includes('failing('));
  const column = lines[row].indexOf('failing');
  const segment = decode(sourcemap.mappings)[row].findLast(([start])=>start<=column);
  assert.deepEqual(segment.slice(2,4),[4,source.split('\n')[4].indexOf('failing')]);
});

test('Flow types in an Expo file survive a plugin that ran',t=>{
  const root = app(t,`module.exports = {plugins:[{name:'transform-remove-console',
    visitor:{CallExpression(path) { if (path.get('callee.object').isIdentifier({name:'console'})) path.remove(); }}}]}`);
  const options = {root,dev:false,platform:'ios',expo:{babel:require.resolve('@babel/core'),scripts:[],caller:{name:'metro'},extend:path.join(root,'babel.config.js')}};
  const file = path.join(root,'a.js');
  const {source,plain} = reduce('// @flow\nconsole.log(1);\nexport default make<Shape>(1);',file,options);
  assert.doesNotMatch(source,/@flow|console/);
  assert.match(transformVendor(source,file,{...options,plain}).code,/make\(1\)/);
  const compared = reduce('export default low<value>(1);',file,options);
  assert.match(transformVendor(compared.source,file,{...options,plain:compared.plain}).code,/low < value > 1/);
});

test('a script of Expo brings its helpers along',t=>{
  const root = app(t,'module.exports = {}');
  const [script,file] = ['script.js','a.js'].map(name=>path.join(root,name));
  const options = {root,dev:false,platform:'ios',expo:{babel:require.resolve('@babel/core'),scripts:[script],caller:{name:'metro'},extend:path.join(root,'babel.config.js')}};
  const compile = name=>{
    const {source,plain} = reduce('class A { #own; read() { return this.#own; } }\nglobalThis.read = new A().read();',name,options);
    return transformVendor(source,name,{...options,plain}).code;
  };
  assert.match(compile(file),/@swc\/helpers/);
  assert.doesNotMatch(compile(script),/require\(|@swc/);
});

test('React Refresh runs in every app file',t=>{
  const root = app(t,`const plugin = {name:'/x/node_modules/react-refresh/cjs/react-refresh-babel.development.js',
    visitor:{Program:{exit(path) { path.pushContainer('body',path.scope.buildUndefinedNode && {type:'DebuggerStatement'}); }}}};
    module.exports = {plugins:[plugin]}`);
  const {source,plain} = reduce('a()',path.join(root,'a.js'),{root,dev:true,platform:'ios'});
  assert.match(source,/debugger/);
  assert.equal(plain.plugins.length,1);
});

test('class fields without a value stay out, as in Babel',()=>{
  const vendor = (source,file='/app/a.ts',minify=false) =>
    transformVendor(source,file,{dev:false,minify,platform:'ios',plain:{platform:{}}}).code;
  const fields = vendor("class A {\n  plain;\n  '';\n  [KEY]: string;\n  static shared;\n  kept = 1;\n  #own;\n  read() { return this.#own; }\n}\nnew A();");
  assert.doesNotMatch(fields,/plain|KEY|shared|""/);
  assert.match(fields,/kept/);
  assert.match(fields,/#own|_own/);
  // One name for each, because any of them alone makes the difference.
  for (const field of ['plain',"'plain'",'[plain]','static plain','other = 1;\n  plain']) {
    const small = vendor('export class A {\n  '+field+';\n  kept = 1;\n}','/app/a.js',true);
    assert.doesNotMatch(small,/plain/,field);
    assert.match(small,/kept/);
  }
  assert.doesNotMatch(vendor('class A {\n  plain\n  other = 2\n}\nnew A();','/app/a.js'),/plain/);
});

test('minified CommonJS files lose top-level code that nothing uses',()=>{
  const {code} = transformVendor("module.exports = () => { if (__DEV__) report(); };\nconst report = () => require('./report');",
    '/app/a.js',{dev:false,minify:true,platform:'ios',plain:{flow:true,platform:{}}});
  assert.match(code,/module\.exports=/);
  assert.doesNotMatch(code,/require/);
});
