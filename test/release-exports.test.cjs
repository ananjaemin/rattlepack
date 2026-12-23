'use strict';
// Release builds write exports that never change as plain values, as Babel
// does, and keep getters for the rest.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const {decode} = require('@jridgewell/sourcemap-codec');
const {bundle} = require('../bundle/index.cjs');
const {wrap} = require('../transform/engine.cjs');
const {transformVendor} = require('../standalone/vendor.cjs');
const {compact,slots} = require('../standalone/compact.cjs');

const kinds = [
  ['readable',{minify:false,sourceMap:'app.map'}],
  ['minified',{minify:true}],
  ['minified with a map',{minify:true,sourceMap:'app.map'}],
];
const build = (source,minify,sourcemap=true)=>{
  const {code,sourcemap:map} = transformVendor(source,'/app/main.ts',{dev:false,minify,sourcemap,platform:'ios'});
  return wrap(code,new Map(),map,false,minify ? compact : slots);
};

function project(t,files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-exports-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  for (const [name,text] of Object.entries({'package.json':'{"private":true}',...files})) {
    fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});
    fs.writeFileSync(path.join(root,name),text);
  }
  return async options=>{
    const context = vm.createContext({});
    const {code} = await bundle({root,entry:'index.ts',workers:1,cacheDir:false,...options});
    vm.runInContext(code,context);
    // Values of another realm have other prototypes.
    return JSON.parse(JSON.stringify(context.result));
  };
}

for (const [kind,options] of kinds) test('exports behave like bindings: '+kind,async t=>{
  const run = project(t,{
    'index.ts':`
      import * as all from './all';
      import {setLive} from './all';
      const kind = key=>'value' in Object.getOwnPropertyDescriptor(require('./all'),key) ? 'value' : 'getter';
      const before = [all.live,all.counter,all.looped,all.again];
      setLive('new');
      globalThis.result = {before,after:all.live,keys:Object.keys(all).sort(),
        values:[all.fixed,all.fn(),typeof all.default,all.Color.Red,all.left,all.right,all.rest,all.renamed,all.missing===undefined,
          all.space.shared,all.star,all.shared,all.odd],
        kinds:Object.fromEntries(['fixed','fn','default','left','live','counter','looped','again','imported'].map(key=>[key,kind(key)]))};`,
    'all.ts':`
      import {imported as other} from './other';
      export * from './other';
      export * as space from './other';
      export {other as imported};
      export const fixed = 1, second = 2;
      export function fn() { return 'fn'; }
      export default class Main {}
      export enum Color { Red = 7 }
      export const {left,nested:[right],...rest} = {left:'l',nested:['r'],more:1};
      const local = 'renamed';
      export {local as renamed};
      export let missing;
      export let live = 'old';
      export function setLive(value) { live = value; }
      export let counter = 0;
      counter++;
      export var looped;
      for (looped of [1,2,3]);
      export var again = 1;
      if (fixed) { var again = 2; }
      export const shared = 'own';
      export const odd = '\\u0000'.length;`,
    'other.ts':"export const imported = 'other', shared = 'theirs', star = 'star';",
  });
  assert.deepEqual(await run(options),{
    before:['old',1,3,2],after:'new',
    keys:['Color','again','counter','default','fixed','fn','imported','left','live','looped','missing','odd','renamed','rest','right',
      'second','setLive','shared','space','star'],
    values:[1,'fn','function',7,'l','r',{more:1},'renamed',true,'theirs','star','own',1],
    kinds:{fixed:'value',fn:'value',default:'value',left:'value',live:'getter',counter:'getter',looped:'getter',again:'getter',
      imported:'getter'},
  });
});

for (const [kind,options] of kinds) test('a circular import sees what has run so far: '+kind,async t=>{
  const run = project(t,{
    'index.ts':"import {seen} from './a'; import {star} from './star'; globalThis.result = [seen,star];",
    // b runs first, and every call of look() later reads a again.
    'a.ts':`import {early,look} from './b';
      export const one = 1, middle = look(), two = 2;
      export function ready() { return 'ready'; }
      export const seen = [early,middle,look()];`,
    'b.ts':`import * as a from './a';
      export const look = ()=>['one','middle','two'].map(key=>a[key]===undefined ? null : key);
      export const early = [Object.keys(a).sort(),a.ready(),look()];`,
    // The star has to find the export that is still to come.
    'star.ts':"import {copy} from './copy'; export const later = 'later'; export const star = ()=>copy(); export {copy};",
    'copy.ts':"export * from './star'; import * as self from './copy'; export const copy = ()=>self.later;",
  });
  const [[early,middle,last]] = await run(options);
  assert.deepEqual(early,[['middle','one','ready','seen','two'],'ready',[null,null,null]]);
  assert.deepEqual(middle,['one',null,null]);
  assert.deepEqual(last,['one','middle','two']);
});

test('the default export of a library file is ready at its end',async t=>{
  const run = project(t,{
    'index.ts':"import value from 'library'; import {before} from 'library/other'; globalThis.result = [value.n,before];",
    'node_modules/library/package.json':'{"name":"library","main":"index.js"}',
    'node_modules/library/index.js':"import other from './other.js'; const value = {n:other+1}; export default value;",
    'node_modules/library/other.js':"import back from './index.js'; export const before = String(back); export default 1;",
  });
  for (const [,options] of kinds) assert.deepEqual(await run(options),[2,'undefined']);
});

test('no module carries its own export helper',()=>{
  const source = "export {a} from './a'; export {b} from './b'; export let c = 1; export const d = 2; export const set = ()=>{ c++; };";
  for (const minify of [false,true]) {
    const {code} = build(source,minify);
    assert.doesNotMatch(code,/getOwnPropertyDescriptor|_export\b/);
    assert.equal(code.match(/\bget [abcd] ?\(/g).length,3);
  }
});

test('a comment or a directive before or inside the exports changes nothing',()=>{
  for (const source of ["'use client';\nexport const a = 1;","/** License */ 'use strict';\nexport const a = 1;",
    'export default /** Hidden */ 1;\n//# sourceMappingURL=main.js.map','const nul = "\\u0000"; export const a = nul;']) {
    for (const minify of [false,true]) assert.doesNotMatch(build(source,minify).code,/__rpDefine\(|=>\w+\)|function\(\)/,source);
  }
  // Someone else's Object, or another object behind the name.
  const head = 'Object.defineProperty(exports, "__esModule", { value: true });\n';
  const define = 'Object.defineProperty(exports, "a", { enumerable: true, get: function() { return a; } });\n';
  const run = code=>slots(code,[]).code;
  assert.match(run(head+define+'var a = 1;'),/exports\.a=a;/);
  assert.doesNotMatch(run(head+define+'var a = 1; exports = {};'),/exports\.a=a;/);
  assert.doesNotMatch(run(head+define+'var a = 1; class Object {}'),/exports\.a=a;/);
  assert.doesNotMatch(run(head+define+'var a = 1; class \\u004fbject {}'),/exports\.a=a;/);
});

test('positions behind an added export still lead to the source',()=>{
  const source = [
    "import {make} from './make';",
    'export const first = make("first"), second = make("second"), third = [make("third"), make("fourth")];',
    'export class Shape { area() { return make("fifth"); } }',
    'export const last = make("sixth"); make("seventh");',
  ].join('\n');
  const rows = source.split('\n');
  for (const minify of [false,true]) {
    const {code,sourcemap} = build(source,minify);
    const lines = code.split('\n');
    const found = new Map();
    decode(sourcemap.mappings).forEach((row,i)=>{
      for (const [column,,line,from] of row) {
        const name = /^["'](\w+)["']/.exec(lines[i].slice(column));
        if (name && name[1]!=='use') found.set(name[1],rows[line].slice(from+1,from+1+name[1].length));
      }
    });
    const names = ['first','second','third','fourth','fifth','sixth','seventh'];
    assert.deepEqual([...found].sort(),names.map(name=>[name,name]).sort());
  }
});
