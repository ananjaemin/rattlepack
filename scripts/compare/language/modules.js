import {test,loaded} from './case.js';
import fallback from './unused/fallback.js';
import * as space from './unused/space.js';
import './unused/effect.js';
import plain,{value,call} from './cjs/plain.js';
import * as plainSpace from './cjs/plain.js';
import marked,{value as two} from './cjs/marked.js';
import hello,{extra} from './cjs/function.js';
import * as helloSpace from './cjs/function.js';
import empty from './cjs/empty.js';
import data from './cjs/data.json';
import {a,late,seen} from './cycle/a.js';
import {change,peek} from './cycle/b.js';
import * as star from './star.js';

test('modules that ran',()=>loaded.slice().sort());
test('default import of CommonJS',()=>[plain.value,marked,typeof hello,hello(),empty]);
test('named import of CommonJS',()=>[value,two,extra]);
test('namespace of CommonJS',()=>[plainSpace.value,plainSpace.default.value,Object.keys(helloSpace).sort()]);
test('imported functions are called without a receiver',()=>call());
test('namespace methods',()=>plain.call());
test('json',()=>data);
test('cycles and live bindings',()=>{
  const before = late();
  change();
  return [a(),before,late(),seen,peek()];
});
test('export star',()=>[star.b,star.value,star.renamed,star.other,typeof star.default,star.inner.a(),'late' in star]);
test('default class name',()=>star.default.name);
test('exports are listed',()=>Object.keys(star).sort());
test('inline require',()=>{
  const {loaded:list} = require('./case.js');
  const before = list.includes('lazy');
  const first = require('./unused/lazy.js'), second = require('./unused/lazy.js');
  return [before,list.includes('lazy'),first===second,first.default];
});
test('a module that throws',()=>{
  const errors = [];
  for (let i = 0;i<2;i++) try { require('./cjs/throws.js'); } catch (error) { errors.push(error.message); }
  return errors;
});
test('missing optional module',()=>{ try { return require('./does-not-exist'); } catch { return 'missing'; } });
test('dynamic import',async()=>{
  const module = await import('./unused/again.js');
  return [module.default,module.value];
});
test('dynamic import of CommonJS',async()=>{
  const module = await import('./cjs/function.js');
  return [typeof module.default,module.extra];
});
test('module this',()=>typeof this);
test('require of a module',()=>[typeof require('./star.js').default,require('./star.js').__esModule]);
