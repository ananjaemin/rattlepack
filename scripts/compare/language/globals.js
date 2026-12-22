import {Platform} from 'react-native';
import {test} from './case.js';

test('environment',()=>[__DEV__,process.env.NODE_ENV,typeof process.env,Platform.OS,Platform.select({ios:'i',android:'a'}),
  Platform.select({native:'n',default:'d'}),Platform.select({web:'w'})]);
test('platform branches',()=>{
  if (Platform.OS==='ios') return 'ios';
  return 'android';
});
test('typeof globals',()=>[typeof global,typeof globalThis,typeof window,typeof module,typeof exports,typeof require,typeof __dirname]);
test('shadowed names',()=>{
  const run = (require,__DEV__,Platform)=>[require('x'),__DEV__,Platform.OS];
  return run(name=>name,'dev',{OS:'none'});
});
test('shadowed process',()=>(process=>process.env.NODE_ENV)({env:{NODE_ENV:'own'}}));
test('delete and in',()=>{ const o = {a:1}; return [delete o.a,'a' in o,Object.isFrozen(Object.freeze(o))]; });
test('strict mode',()=>{ const o = Object.freeze({a:1}); o.a = 2; return o; });
