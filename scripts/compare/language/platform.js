import {Platform,Platform as Renamed} from 'react-native';
import * as ReactNative from 'react-native';
import {test} from './case.js';
import {Platform as Mine} from './platform-mine.js';

test('platform name',()=>[Platform.OS,Renamed.OS,ReactNative.Platform.OS,require('react-native').Platform.OS]);
test('platform select',()=>[
  Platform.select({ios:'i',android:'a',default:'d'}),
  Platform.select({native:'n',default:'d'}),
  Platform.select({web:'w',default:'d'}),
  Platform.select({web:'w'}),
  Platform.select({ios:{os:Platform.OS},native:[Platform.select({ios:1,android:2})]}),
]);
// Only the platform that has the file may look for it.
test('platform select drops requests',()=>[
  Platform.select({ios:()=>typeof require('./platform-only.ios.js'),default:()=>'other'})(),
  Platform.select({web:()=>require('./does-not-exist-on-web.js'),default:()=>'native'})(),
]);
test('platform select methods',async()=>[
  Platform.select({ios() { return this===undefined || this===globalThis; },default() { return 'default'; }})(),
  await Platform.select({async native() { return 'async'; }})(),
  [...Platform.select({*default() { yield 1; }})()],
]);
test('platform select without a semicolon',()=>{
  const seen = [Platform.OS]
  const push = value=>seen.push(value)
  Platform.select({ios:()=>push('i'),default:()=>push('d')})()
  Platform.OS === 'ios' && push('ios')
  return seen
});
test('platform select at run time',()=>{
  const more = {default:'spread'};
  return [Platform.select({...more}),Platform.select(more),Platform?.OS,Platform['OS']];
});
test('platform of another module',()=>[Mine.OS,Mine.select({ios:1,default:2})]);
test('platform parameter',()=>(Platform=>[Platform.OS,Platform.select({ios:1})])({OS:'mine',select:()=>'mine'}));
