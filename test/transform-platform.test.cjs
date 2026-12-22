'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {inlinePlatform} = require('../transform/platform.cjs');
const {compile} = require('../transform/engine.cjs');
const {transformVendor} = require('../standalone/vendor.cjs');

const inline = (source,file = '/app/view.js',platform = 'ios')=>
  inlinePlatform(source,file,platform).replace(/ {2,}/g,' ');
const head = "import {Platform} from 'react-native';";

test('Platform is replaced only where it is React Native\'s',()=>{
  const same = source=>assert.equal(inline(source),source);
  assert.equal(inline(head+'f(Platform.OS)'),head+'f("ios" )');
  assert.equal(inline("const R=require('react-native');const {Platform:P}=R;f(P.OS,R.Platform.OS)"),
    "const R=require('react-native');const {Platform:P}=R;f(\"ios\",\"ios\" )");
  assert.equal(inline("import * as RN from 'react-native';f(RN.Platform.OS)"),"import * as RN from 'react-native';f(\"ios\" )");
  same("import {Platform} from './mine';f(Platform.OS)");
  same(head+'function f(Platform){return Platform.OS}');
  same("let P=require('react-native').Platform;P=mine;f(P.OS)");
  same("import type {Platform} from 'react-native';f(x.Platform.OS)");
  same(head+"f(Platform?.OS,Platform['OS'],Platform.Version)");
  same(head+'Platform.OS=1;delete Platform.OS;[Platform.OS]=[1];({a:Platform.OS}=b);for(Platform.OS of c);');
  // The tag that keeps an import apart from a require() of the same module.
  assert.match(inline("import {Platform} from 'react-native#rattle:import';f(Platform.OS)"),/f\("ios" /);
  // React Native's own files import it by path.
  const own = "import Platform from '../Utilities/Platform';f(Platform.OS)";
  assert.match(inline(own,'/app/node_modules/react-native/Libraries/Text/Text.js'),/f\("ios" \)/);
  assert.equal(inline(own,'/app/Libraries/Text/Text.js'),own);
  assert.equal(inline(head+'f(Platform.OS)',undefined,null),head+'f(Platform.OS)');
});

test('Platform.select keeps one value, in place',()=>{
  const pick = (object,platform)=>inline(head+'x=Platform.select('+object+');',undefined,platform).slice(head.length);
  assert.equal(pick('{ios:a,android:b}'),'x=( a) ;');
  assert.equal(pick('{ios:a,android:b}','android'),'x=( b) ;');
  assert.equal(pick("{'native':a,default:b}"),'x=( a) ;');
  assert.equal(pick('{web:a,default:(b,c)}'),'x=( (b,c)) ;');
  assert.equal(pick('{web:a}'),'x=undefined ;');
  assert.equal(pick('{ios:Platform.select({ios:Platform.OS})}'),'x=( ( "ios" ) ) ;');
  assert.equal(pick('{async ios(){}}'),'x=(async function (){}) ;');
  for (const dynamic of ['{...a,ios:b}','{[a]:b}','{get ios(){}}','a']) {
    assert.equal(pick(dynamic),'x=Platform.select('+dynamic+');');
  }
  const source = head+"/* 한😃 @flow */\nx=Platform.select({\n  android:1,\n  ios:value,\n});\nafter";
  const output = inlinePlatform(source,'/app/view.js','ios');
  for (const word of ['value','after']) assert.equal(output.indexOf(word),source.indexOf(word));
  assert.equal(inline(head+'\nf\nPlatform.select({ios:g})()\nh'),head+'\nf\n{( g) ()}\nh');
});

test('a request behind another platform is never collected',async()=>{
  const source = head+`import {a} from './a';import {b} from './b';
    export const x = Platform.select({ios:()=>require('./ios'),android:()=>require('./android')});
    export const y = Platform.select({ios:a,android:b});`;
  for (const options of [{dev:true},{},{minify:true}]) {
    const {dependencies} = await compile(source,'/app/view.ts',{...options,platform:'android'});
    // Babel drops unused TypeScript imports before it inlines, so ./a still runs.
    assert.deepEqual(dependencies.map(item=>item.name),['react-native','./a','./b','./android']);
    const {code} = transformVendor(source,'/app/node_modules/x/view.js',{dev:false,...options,platform:'ios'});
    assert.match(code,/\.\/ios/);
    assert.doesNotMatch(code,/\.\/android/);
  }
});
