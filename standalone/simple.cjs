'use strict';
const {finish} = require('./compact.cjs');

// Recognize only SWC's leading default-export descriptor and contiguous
// loader declarations. Anything else goes through the normal AST visitor.
// No column padding is needed here because source maps use the full path.
const header = /^"use strict";Object\.defineProperty\(exports,"__esModule",\{value:!0\}\),Object\.defineProperty\(exports,"default",\{enumerable:!0,get:function\(\)\{return (\w)\}\}\);/;
const first = /^var (\w)=require\("([@./\w-]+)"\)/;
const next = /,(\w)=\/\*#__PURE__\*\/(\w)\._\(require\("([@./\w-]+)"\)\)/y;

function compactDefault(body,modes) {
  const match = header.exec(body);
  if (!match) return null;
  let rest = body.slice(match[0].length);
  if (/__rpDefine|\\u|\beval\b|\bObject\b/.test(rest)) return null;

  const deps = [];
  function add(name) {
    const isESMImport = modes.get(name)==='import';
    deps.push({name,data:{key:JSON.stringify([name,isESMImport]),asyncType:null,isESMImport,locs:[]}});
  }

  let prefix = '"use strict";__rpDefine(exports,"default",function(){return '+match[1]+'});';
  if (rest.includes('require')) {
    const loader = first.exec(rest);
    if (!loader) return null;
    add(loader[2]);
    prefix += 'var '+loader[1]+'=require(0)';
    let offset = loader[0].length;
    for (;;) {
      next.lastIndex = offset;
      const item = next.exec(rest);
      if (!item) break;
      if (item[2]!==loader[1] || deps.some(dep=>dep.name===item[3])) return null;
      prefix += ','+item[1]+'=/*#__PURE__*/require('+deps.length+','+item[2]+')';
      add(item[3]);
      offset = next.lastIndex;
    }
    rest = rest.slice(offset);
    if (rest.includes('require')) return null;
  }
  return finish(prefix+rest,deps,undefined,true);
}
module.exports = {compactDefault};
