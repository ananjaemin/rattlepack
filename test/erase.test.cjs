'use strict';
const {test} = require('node:test');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const {eraseComponentTypes,eraseTypeImports,required,called} = require('../transform/erase.cjs');
const {inlinePlatform,inlineText} = require('../transform/platform.cjs');
const {spec} = require('../standalone/codegen.cjs');
const {transformVendor} = require('../standalone/vendor.cjs');

test('type imports are blanked in place, or left to the parser',()=>{
  const erase = source=>eraseTypeImports(source)?.replace(/ {2,}/g,' ') ?? null;
  assert.equal(erase("import {type A} from 'a';\nb;"),' \nb;');
  assert.equal(erase("import {\n  type A,\n  typeof B as C,\n} from 'a';\nb;"),' \n \n \n \nb;');
  for (const source of ["import {type A, b} from 'a';","import {type, b} from 'a';","import type {A} from 'a';","a;"]) {
    assert.equal(erase(source),source);
  }
  for (const source of ["import {type as as} from 'a';","x;import {type A} from 'a';","import {type A /* , b */} from 'a';",
    "import {type A} from 'a'","`\nimport {type A} from 'a';\n`"]) assert.equal(erase(source),null,source);
});

test('component types are erased where only a type can be',()=>{
  const erase = source=>eraseComponentTypes(source).replace(/ {2,}/g,' ');
  assert.equal(erase('const A: component(a: string) = b;'),'const A: any = b;');
  assert.equal(erase("export type A = component(\n  ref: Ref<() => void>, // )\n  ...{a: ')'},\n);"),
    'export type A = any \n \n \n ;');
  assert.equal(erase('const A: component<T>(a: T) = b;'),'const A: any = b;');
  assert.equal(erase('const A = b as component(a: string);'),'const A = b as any ;');
  assert.equal(erase('export default A as component(a: string);'),'export default A as any ;');
  assert.equal(erase('const A:\n  component(a: string) = b;'),'const A:\n any = b;');
  for (const source of ['component(a);','const a = component(b);','f({component: component(a)});','a ? b : component(c);',
    'const A: component(a: string) renders B = c;','`\nconst A: component(a) = b;`','// const A: component(a','const a = {\n b: component(c),\n};',
    "const a = 'const A: component(b)';"]) assert.equal(erase(source),source);
  const {code} = transformVendor("// @flow\nconst A: component(ref?: Ref<B>, ...C) = d;\nexport default A as component(...C);",
    'a.js',{dev:false,minify:false});
  const exports = {};
  vm.runInNewContext(code,{exports,d:1});
  assert.equal(exports.default,1);
});

test('required names come from the text only when it is certain',()=>{
  const names = source=>required(source) && [...required(source).keys()];
  assert.deepEqual(names("import a from 'a';require('b');require( \"c\" , );"),['b','c']);
  assert.deepEqual(names("import a from 'a';\n// require(b)\n * Do require.\n"),[]);
  assert.deepEqual(names("import type {A} from 'a';\nimport {type B, typeof C as D} from 'a';\nrequire('a');"),['a']);
  assert.deepEqual(names("typeof require;f(require);"),[]);
  for (const source of ["import a from 'a';require('a');","import {type A, b} from 'a';\nrequire('a');","require(a);","require.resolve('a');",
    "require/**/('a');","require?.('a');","require(`a`);","import('a');","\\u0072equire('a');","require('a');'a';",
    "export {type, a} from 'a';\nrequire('a');"]) assert.equal(names(source),null,source);
});

test('the names in compiled code come from the text only when it is certain',()=>{
  const names = code=>called(code) && [...called(code)];
  assert.deepEqual(names('const a = _interop(require("a"));\n// require("b")\nconst b = "c", d = /*#__PURE__*/ e(require(\'d\'))(require("a"));\n`c`'),['a','d']);
  assert.deepEqual(names('/* a */ requireNative("a");\nconst b = a._require("c");'),[]);
  for (const code of ['const a = `\nrequire("a")`;','const a = "\\"require("b")";','const a = "\\\nrequire("b")";','/*\nrequire("a")\n*/','/*/ require("a") */',
    'const a = /"/, b = require("a");',"const a = 'require(\"a\")';",'a.require("a");','new require("a");','$require("a");','require(a);','require.resolveWeak("a");',
    'function require() {}','require("\\x61");','r\\u0065quire("a");','a();'.repeat(300)+'require("a");']) assert.equal(names(code),null,code);
});

test('React Native\'s own Platform.OS is replaced without a parser',()=>{
  const file = '/app/node_modules/react-native/Libraries/Text/Text.js';
  const head = "import Platform from '../Utilities/Platform';\n";
  const both = body=>{
    const text = inlineText(head+body,file,'ios');
    if (text!==null) assert.equal(text+'\n// .select',inlinePlatform(head+body+'\n// .select',file,'ios'));
    return text?.slice(head.length).replace(/ {2,}/g,' ') ?? null;
  };
  assert.equal(both("if (Platform.OS === 'ios') a(b && Platform.OS);"),"if (\"ios\" === 'ios') a(b && \"ios\" );");
  assert.equal(both('const a =\n  // Why.\n  Platform.OS;\n// Platform is here.'),'const a =\n // Why.\n "ios" ;\n// Platform is here.');
  assert.equal(both('f(Platform.Version, Platform.OS);'),'f(Platform.Version, "ios" );');
  for (const body of ['f(Platform);','(Platform.OS = 1);','(Platform.OS += 1);','(Platform.OS++);','(++Platform.OS);',"f('(Platform.OS');",
    "f('it', \"(Platform.OS\");",'`\n(Platform.OS`;','a.Platform.OS;','f(Platform.select({ios:Platform.OS}));','function f(Platform) { return Platform.OS; }',
    'delete Platform.OS;']) assert.equal(both(body),null,body);
  assert.equal(inlineText("import Platform from './mine';\nf(Platform.OS);",file,'ios'),null);
  assert.equal(inlineText('f(Platform.OS);',file,'ios'),null);
  assert.equal(inlineText(head+'f(Platform.OS);','/app/Text.js','ios'),null);
});

test('only a default export asks for a generated view config',()=>{
  for (const source of ["export default codegenNativeComponent<A>('B');","export default (codegenNativeComponent<A>('B'): C);",
    "export default (\n  // Why (not).\n  /* a * b */ codegenNativeComponent('B')\n);"]) assert.match(source,spec);
  for (const source of ["import codegenNativeComponent from 'a';\nexport default a;",'export default function codegenNativeComponent() {}',
    'export default '+'// ( /**/ '.repeat(2000)]) assert.doesNotMatch(source,spec);
});
