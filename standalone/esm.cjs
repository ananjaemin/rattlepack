'use strict';
// Single-pass production lowering for plain vendor JS. SWC still parses,
// lowers and mangles the source. Only its exact generated prefix is replaced.
// Any unrecognized loader or captured wrapper parameter takes the AST path.
const swc = require('@swc/core');
const { es2020, assumptions, commonjs } = require('../transform/target.cjs');
const head =
  /^("use strict";)?Object\.defineProperty\(exports,"__esModule",\{value:true\}\);Object\.defineProperty\(exports,"default",\{enumerable:true,get:function\(\)\{return (\w+)\}\}\);/;
const load = /var (\w+)=require\("@swc\/helpers\/_\/_interop_require_default"\);/y;
const item = /var (\w+)=\/\*#__PURE__\*\/(\w+)\._\(require\("(\.\/[\w.-]+)"\)\);/y;
const config = {
  swcrc: false,
  configFile: false,
  minify: true,
  env: es2020,
  module: commonjs,
  jsc: { assumptions, externalHelpers: true, minify: { compress: false, mangle: true } },
};
function esm(source) {
  if (source.includes('codegenNativeComponent')) return;
  if (source.includes('export {')) return barrel(source);
  if (
    !/export default (?:[\w$]+|\{[\w$,\s]+\});\s*$/.test(source) ||
    /\brequire\b|\\u|@flow|__DEV__|\bPlatform\b|\beval\b|\bimport\s*[.(]/.test(source)
  )
    return;
  let code;
  try {
    code = swc.transformSync(source, config).code;
  } catch {
    return;
  }
  const m = head.exec(code);
  if (!m || /\$[remd]/.test(code)) return;
  let cursor = m[0].length;
  const dependencies = [];
  let prefix = '';
  load.lastIndex = cursor;
  const helper = load.exec(code);
  if (helper) {
    const name = '@swc/helpers/_/_interop_require_default';
    dependencies.push({ request: name, mode: 'require', key: JSON.stringify([name, false]) });
    prefix += 'var ' + helper[1] + '=$r(0);';
    cursor = load.lastIndex;
    for (;;) {
      item.lastIndex = cursor;
      const dep = item.exec(code);
      if (!dep || dep[2] !== helper[1]) break;
      prefix += 'var ' + dep[1] + '=$r(' + dependencies.length + ',' + helper[1] + ');';
      dependencies.push({ request: dep[3], mode: 'import', key: JSON.stringify([dep[3], true]) });
      cursor = item.lastIndex;
    }
  }
  const rest = code.slice(cursor);
  if (
    /require|\bprocess\b|\bmodule\b|\bexports\b|\b(?:var|const|let|function|class) Object\b|\beval\b/.test(
      rest,
    )
  )
    return;
  // The export is the last statement. Before it, only a circular import can look.
  return {
    code:
      '__p(function($r,$m,$e){' +
      (m[1] ?? '') +
      (dependencies.length ? '$e.default=void 0;' : '') +
      prefix +
      rest +
      ';$e.default=' +
      m[2] +
      '},1);',
    dependencies,
    compact: true,
  };
}

const reexport =
  /export\s*\{\s*default(?:\s+as\s+([\w$]+))?\s*\}\s*from\s*(['"])(\.\/[\w.-]+)\2\s*(?:;|$)\s*/y;
function barrel(source) {
  // Never scan past executable statements looking for a later comment end.
  let pos = source.search(/\S/);
  if (source.startsWith('/*', pos)) {
    const end = source.indexOf('*/', pos + 2);
    if (end < 0) return;
    pos = end + 2;
    while (/\s/.test(source[pos])) pos++;
  }
  const names = [],
    paths = new Map();
  while (pos < source.length) {
    reexport.lastIndex = pos;
    const item = reexport.exec(source);
    if (!item) return;
    if (!paths.has(item[3])) paths.set(item[3], paths.size);
    names.push([item[1] || 'default', paths.get(item[3])]);
    pos = reexport.lastIndex;
  }
  if (
    names.length < 1 ||
    new Set(names.map((n) => n[0])).size !== names.length ||
    names.some(([n]) => n === '__esModule' || !/^[$a-zA-Z_]/.test(n))
  )
    return;
  const dependencies = ['@swc/helpers/_/_interop_require_default', ...paths.keys()].map((request, i) => ({
    request,
    mode: i ? 'import' : 'require',
    key: JSON.stringify([request, !!i]),
  }));
  // Preserve SWC's lexicographic export order and source-order loading.
  // Aliases share one slot. Register getters before evaluating dependencies.
  names.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const code =
    '__p(function(r,m,e,d){const n=' +
    JSON.stringify(names) +
    ',v=[];n.forEach(x=>d(e,x[0],()=>v[x[1]].default));const h=r(0);for(let i=0;i<' +
    paths.size +
    ';i++)v[i]=r(i+1,h)},1);';
  return { code, dependencies, compact: true };
}
module.exports = { esm };
