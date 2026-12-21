const {test} = require('node:test');
const assert = require('node:assert/strict');
const {extract} = require('../graph/extract.cjs');
const edge = (request, mode = 'import', async = false) => ({request, mode, async});

test('Flow components preserve static, re-export and dynamic edge order', () => {
  assert.deepEqual(extract(`
    import type {Props} from './props';
    import typeof Thing from './thing';
    import {type Other} from './other';
    import './init';
    import {type Item, render} from './render';
    export * from './api';
    export type {T} from './types';
    component View(data: Props) {
      const load = () => import('./lazy');
      return <Button icon={require('./icon')} />;
    }
  `, 'View.js'), [edge('./init'), edge('./render'), edge('./api'),
    edge('./lazy', 'import', true), edge('./icon', 'require')]);
});

test('TSX skips types, tracks runtime expressions and literal templates', () => {
  assert.deepEqual(extract(`
    import type {Props} from './props';
    export {type T} from './only';
    type Remote = import('./types').T;
    import Foo = require('./foo');
    const v = <View load={() => import(\`./part\`)} />;
    export {Foo} from './bar';
  `, 'example.tsx'), [edge('./foo', 'require'), edge('./part', 'import', true), edge('./bar')]);
});

test('ignore comments, strings, computed paths, shadowed and member calls', () => {
  assert.deepEqual(extract(`
    // require('comment')
    const s = "import('string')";
    require(path); obj.require('member'); import('./' + file);
    function a(require) { return () => require('parameter'); }
    function b() { require('local'); var require; }
    { const {require} = obj; require('destructured'); }
    require('global');
  `, 'index.js'), [edge('global', 'require')]);
  assert.deepEqual(extract('{"name":"x"}', 'package.json'), []);
  assert.throws(() => extract('const broken = ;', 'bad.js'), SyntaxError);
});

test('raw Hermes nodes retain conditional order and cooked template specifiers', () => {
  assert.deepEqual(extract(
    "const pick = ok ? require(`./first`) : require('./second'); import(`./lazy`);",
    'conditional.js'
  ), [edge('./first', 'require'), edge('./second', 'require'), edge('./lazy', 'import', true)]);
});
