'use strict';
const {parseSync,Visitor} = require('oxc-parser');
const swc = require('@swc/core');
const {compress} = require('../transform/target.cjs');

const compact = (...args)=>rewrite(finish,...args);
// The same without minifying. Xcode and Gradle ask for readable code and hand it
// to Hermes, which drops spaces itself but keeps every string and helper.
const slots = (...args)=>rewrite(plain,...args);
const pure = /\/\*#__PURE__\*\/ ?$/;
const marker = /^Object\.defineProperty\(exports,\s*"__esModule",\s*\{\s*value:\s*(?:!0|true)\s*\}\)$/;
const getter = /^Object\.defineProperty\(exports,\s*"[a-zA-Z_$][\w$]*",\s*\{\s*enumerable:\s*(?:!0|true),\s*get:\s*function\(\)\s*\{\s*return [\w$]+;?\s*\}\s*\}\)$/;

// Production factories receive a slot loader. Never rewrite a string, comment,
// shadowed binding or indirect reference that happens to spell "require".
function rewrite(output,body,dependencies,sourcemap,parsed) {
  if (body.includes('__rpDefine') || /\beval\s*\(/.test(body)) return null;
  const slots = new Map(dependencies.map(({name},i)=>[name,i]));
  let packed = body;
  let esm = false;
  if (body.includes('require') || body.includes('Object.defineProperty')) {
    const ast = parsed ?? parseSync('factory.js',body);
    if (ast.errors.length) return null;
    const edits = [];
    // A nested function can supply its own Object implementation.
    // Restrict sharing to SWC's module-level expression statements.
    const top = new Set();
    for (const stmt of ast.program.body) {
      if (stmt.type!=='ExpressionStatement') continue;
      const expr = stmt.expression;
      for (const node of expr.type==='SequenceExpression' ? expr.expressions : [expr]) top.add(node.start);
    }
    const canShare = !body.includes('\\u') &&
      !/\b(?:let|var|const|class|function)\s+Object\b/.test(body);
    function replace(start,end,text) {
      // Keep line breaks, so that later lines keep their number.
      const [first,...lines] = body.slice(start,end).split('\n');
      edits.push([start,end,[text.padEnd(first.length),...lines.map(line=>' '.repeat(line.length))].join('\n')]);
    }
    // SWC marks interop calls as pure. Loading a module is not, so an unused
    // import would be dropped along with the module's side effects.
    function keep(start) {
      const mark = pure.exec(body.slice(Math.max(0,start-14),start));
      if (mark) replace(start-mark[0].length,start,'');
    }
    const wrapped = new Set();
    let identifiers = 0, calls = 0;
    new Visitor({
      Identifier(node) { if (node.name==='require') identifiers++; },
      CallExpression(node) {
        // SWC emits helper._(require("...")) for interop. The loader
        // can perform both operations without changing the method receiver
        // or the order of the property lookup and module initialization.
        if (wrapped.has(node.start)) return;
        const member = node.callee;
        if (member.type==='MemberExpression' && !member.computed && !member.optional &&
            member.property.name==='_' && member.object.type==='Identifier' &&
            node.arguments.length===1 && !node.optional) {
          const inner = node.arguments[0];
          if (inner.type==='CallExpression' && inner.callee.type==='Identifier' &&
              inner.callee.name==='require' && inner.arguments.length===1 &&
              inner.arguments[0].type==='Literal' && slots.has(inner.arguments[0].value)) {
            const slot = slots.get(inner.arguments[0].value);
            const value = 'require('+slot+','+member.object.name+')';
            if (value.length<=node.end-node.start && !/[\r\n]/.test(body.slice(node.start,node.end))) {
              keep(node.start);
              replace(node.start,node.end,value);
              wrapped.add(inner.start);
              calls++;
            }
          }
        }
        // Only share SWC's exact descriptors. Keep the getter itself so
        // live bindings and circular imports retain their original behavior.
        if (canShare && top.has(node.start) && node.callee.type==='MemberExpression' &&
            body.startsWith('Object.defineProperty(exports,',node.start)) {
          const call = body.slice(node.start,node.end);
          if (marker.test(call)) {
            // SWC's leading interop marker can be installed by the loader
            // before the first statement. Preserve all original map columns.
            if (['','"use strict";'].includes(body.slice(0,node.start).trim()) && /[,;]/.test(body[node.end])) {
              // What follows a comma may be a function called in place, which
              // cannot start a statement.
              replace(node.start,node.end+1,body[node.end]===',' ? '0,' : '');
              esm = true;
            } else replace(node.start,node.end,'__rpDefine(exports)');
          } else if (getter.test(call)) {
            const [,key,desc] = node.arguments;
            replace(node.start,key.start,'__rpDefine(exports,');
            replace(desc.start,desc.properties[1].value.start,'');
            replace(node.end-2,node.end-1,'');
          }
        }
        if (node.callee.type!=='Identifier' || node.callee.name!=='require' || node.arguments.length!==1) return;
        const arg = node.arguments[0];
        if (arg.type!=='Literal' || !slots.has(arg.value)) return;
        const slot = String(slots.get(arg.value));
        const width = arg.end-arg.start;
        if (width<slot.length || /[\r\n]/.test(body.slice(arg.start,arg.end))) return;
        calls++;
        keep(node.start);
        edits.push([arg.start,arg.end,slot.padEnd(width)]);
      },
    }).visit(ast.program);
    if (calls!==identifiers) return null;
    // Keep the same UTF-16 columns until the minifier composes the maps.
    const chunks = [];
    let cursor = 0;
    for (const [start,end,value] of edits.sort((a,b)=>a[0]-b[0])) {
      if (start<cursor) return null;
      chunks.push(body.slice(cursor,start),value);
      cursor = end;
    }
    packed = chunks.join('')+body.slice(cursor);
  }
  return output(packed,dependencies,sourcemap,esm);
}
function plain(packed,dependencies,sourcemap,esm) {
  return {dependencies,code:'__p(function(require,module,exports,__rpDefine){\n'+packed+'\n}'+(esm?',1);':');'),
    sourcemap:sourcemap && {...sourcemap,mappings:';'+sourcemap.mappings},compact:true};
}
function finish(packed,dependencies,sourcemap,esm) {
  const result = swc.transformSync('__p(function(require,module,exports,__rpDefine){\n'+packed+'\n});',{
    isModule:false,swcrc:false,configFile:false,minify:true,
    jsc:{target:'es2020',minify:{compress,mangle:true}},
    sourceMaps:!!sourcemap,inlineSourcesContent:false,
    inputSourceMap:sourcemap ? JSON.stringify({...sourcemap,mappings:';'+sourcemap.mappings}) : false,
  });
  if (!result.code.endsWith(');')) return null;
  const code = esm ? result.code.slice(0,-2)+',1);' : result.code;
  return {dependencies,code,sourcemap:result.map ? JSON.parse(result.map) : undefined,compact:true};
}
module.exports = {compact,finish,slots};
