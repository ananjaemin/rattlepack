'use strict';
const {parseSync,Visitor} = require('oxc-parser');
const swc = require('@swc/core');
const {decode,encode} = require('@jridgewell/sourcemap-codec');
const {compress} = require('../transform/target.cjs');

const compact = (...args)=>rewrite(finish,...args);
// The same without minifying. Xcode and Gradle ask for readable code and hand it
// to Hermes, which drops spaces itself but keeps every string and helper.
const slots = (...args)=>rewrite(plain,...args);
const pure = /\/\*#__PURE__\*\/ ?$/;
const comment = /\/\*[\s\S]*?\*\/|\/\/.*/g;
const marker = /^Object\.defineProperty\(exports,\s*"__esModule",\s*\{\s*value:\s*(?:!0|true)\s*\}\)$/;
const getter = /^Object\.defineProperty\(exports,\s*"[a-zA-Z_$][\w$]*"\s*,\s*\{\s*enumerable:\s*(?:!0|true),\s*get:\s*function\(\)\s*\{\s*return [\w$.]+;?\s*\}\s*\}\)$/;
// Defines several exports at once. SWC puts a copy in every module.
const definer = /^function(?: _export)?\((\w+),\s*(\w+)\)\s*\{\s*for\s*\(var (\w+) in \2\)\s*Object\.defineProperty\(\1,\s*\3,\s*\{\s*enumerable:\s*(?:!0|true),\s*get:\s*Object\.getOwnPropertyDescriptor\(\2,\s*\3\)\.get\s*\}\);?\s*\}$/;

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
    const edits = [], moved = [];
    // A nested function can supply its own Object implementation.
    // Restrict sharing to SWC's module-level expression statements.
    const top = [];
    for (const stmt of ast.program.body) {
      if (stmt.type!=='ExpressionStatement') continue;
      const expr = stmt.expression;
      for (const node of expr.type==='SequenceExpression' ? expr.expressions : [expr]) {
        if (node.type==='CallExpression') top.push(node);
      }
    }
    const canShare = !/\\u\{?0*(?:4f|62|6a|65|63|74)/i.test(body) &&
      !/\b(?:let|var|const|class|function)\s+Object\b/.test(body);
    function replace(start,end,text) {
      // Keep line breaks, so that later lines keep their number.
      const [first,...lines] = body.slice(start,end).split('\n');
      if (!lines.length && text.length>first.length) moved.push([end,text.length-first.length]);
      edits.push([start,end,[text.padEnd(first.length),...lines.map(line=>' '.repeat(line.length))].join('\n')]);
    }
    // SWC marks interop calls as pure. Loading a module is not, so an unused
    // import would be dropped along with the module's side effects.
    function keep(start) {
      const mark = pure.exec(body.slice(Math.max(0,start-14),start));
      if (mark) replace(start-mark[0].length,start,'');
    }
    // Names given a value anywhere, whatever they refer to there.
    const assigned = new Set();
    function loop({left}) {
      if (left.type==='VariableDeclaration') for (const {id} of left.declarations) bound(id,assigned);
      else bound(left,assigned);
    }
    const wrapped = new Set();
    let identifiers = 0, calls = 0;
    new Visitor({
      Identifier(node) { if (node.name==='require') identifiers++; },
      AssignmentExpression(node) { bound(node.left,assigned); },
      UpdateExpression(node) { bound(node.argument,assigned); },
      ForInStatement: loop,
      ForOfStatement: loop,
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
    if (canShare) exported();
    // Only SWC's exact descriptors are touched.
    function exported() {
      const helper = ast.program.body.find(node=>node.type==='FunctionDeclaration' && node.id.name==='_export' &&
        definer.test(body.slice(node.start,node.end)));
      const first = ast.program.body.find(node=>!node.directive);
      let found, shared = false;
      for (const node of top) {
        const [target,second,desc] = node.arguments;
        if (target?.type!=='Identifier' || target.name!=='exports') continue;
        const call = body.slice(node.start,node.end).replace(comment,'');
        if (marker.test(call)) {
          // SWC's leading interop marker can be installed by the loader
          // before the first statement. Preserve all original map columns.
          if (node.start===first.start && /[,;]/.test(body[node.end])) {
            // What follows a comma may be a function called in place, which
            // cannot start a statement.
            replace(node.start,node.end+1,body[node.end]===',' ? '0,' : '');
            esm = true;
          } else replace(node.start,node.end,'__rpDefine(exports)');
        } else if (getter.test(call)) {
          found ??= constants();
          const local = desc.properties[1].value.body.body[0].argument;
          const text = esm && assign([[second.value,local]],node.start);
          if (text) replace(node.start,node.end,text);
          else {
            replace(node.start,second.start,'__rpDefine(exports,');
            replace(desc.start,desc.properties[1].value.start,'');
            replace(desc.end-1,desc.end,'');
          }
        } else if (esm && second?.type==='ObjectExpression' && (node.callee.type==='FunctionExpression' ?
            definer.test(body.slice(node.callee.start,node.callee.end)) :
            helper && node.callee.type==='Identifier' && node.callee.name==='_export')) {
          found ??= constants();
          const names = second.properties, rest = [];
          const values = names.flatMap(item=>{
            const local = item.value.body.body[0].argument;
            if (item.key.type==='Identifier' && value(local)) return [[item.key.name,local]];
            rest.push(item);
            return [];
          });
          const text = assign(values,node.start);
          if (!rest.length) replace(node.start,node.end,text);
          else {
            replace(node.start,second.start,(values.length ? text+',' : '')+'__rpDefine(exports,');
            if (values.length) names.forEach((item,i)=>{
              if (!rest.includes(item)) replace(item.start,names[i+1]?.start ?? item.end,'');
            });
          }
          if (node.callee.type==='Identifier') shared = true;
        }
      }
      if (shared) replace(helper.start,helper.end,'');
      if (found) for (const {end,next,kind,text} of found.after) {
        if (next) replace(end,next,';'+text+kind+' ');
        else replace(end,end,(kind && body[end-1]!==';' ? ';' : '')+text);
      }

      // Where each name declared once at the top gets its only value.
      function constants() {
        const places = new Map(), others = [];
        const add = (name,place)=>places.set(name,places.has(name) ? null : place);
        for (const stmt of ast.program.body) {
          if (stmt.type==='FunctionDeclaration') add(stmt.id.name,{hoisted:true});
          else if (stmt.type==='ClassDeclaration') add(stmt.id.name,{end:stmt.end,text:''});
          else if (stmt.type==='VariableDeclaration') stmt.declarations.forEach((item,i)=>{
            // A later value may already read the export, so the declaration
            // is split at the comma.
            const next = stmt.declarations[i+1]?.start;
            const split = !next || /^,\s*$/.test(body.slice(item.end,next));
            const place = split ? {end:next ? item.end : stmt.end,next,kind:stmt.kind,text:''} : null;
            const names = new Set();
            bound(item.id,names);
            for (const name of names) add(name,place);
          });
          else if (stmt.type!=='ExpressionStatement') others.push(stmt);
        }
        // Blocks and loops can declare the same variable again.
        if (others.length) {
          const again = new Set();
          new Visitor({
            VariableDeclarator(node) { bound(node.id,again); },
            FunctionDeclaration(node) { again.add(node.id.name); },
          }).visit({...ast.program,body:others});
          for (const name of again) if (places.has(name)) places.set(name,null);
        }
        return {places,after:new Set()};
      }
      function value(local) {
        return local.type==='Identifier' && !assigned.has(local.name) && !assigned.has('exports') && found.places.get(local.name);
      }
      // As Babel does: functions are there from the start, and the rest is
      // undefined until its declaration has run, also in a circular import.
      function assign(values,at) {
        const now = [], later = [];
        for (const [name,local] of values) {
          const place = value(local);
          if (!place || name==='__proto__') return null;
          if (place.hoisted || place.end<=at) now.push('exports.'+name+'='+local.name);
          else {
            later.push('exports.'+name+'=');
            place.text += 'exports.'+name+'='+local.name+';';
            found.after.add(place);
          }
        }
        // Without dependencies nobody can look before the module has finished.
        if (later.length && dependencies.length) now.push(later.join('')+'void 0');
        return now.join() || '0';
      }
    }
    // Keep the same UTF-16 columns until the minifier composes the maps.
    const chunks = [];
    let cursor = 0;
    for (const [start,end,value] of edits.sort((a,b)=>a[0]-b[0] || a[1]-b[1])) {
      if (start<cursor) return null;
      chunks.push(body.slice(cursor,start),value);
      cursor = end;
    }
    packed = chunks.join('')+body.slice(cursor);
    if (sourcemap && moved.length) sourcemap = move(sourcemap,body,moved);
  }
  return output(packed,dependencies,sourcemap,esm);
}
// The names a declaration or an assignment gives a value.
function bound(node,names) {
  if (!node) return;
  if (node.type==='Identifier') names.add(node.name);
  else if (node.type==='ObjectPattern') for (const item of node.properties) bound(item.value ?? item.argument,names);
  else if (node.type==='ArrayPattern') for (const item of node.elements) bound(item,names);
  else if (node.type==='AssignmentPattern') bound(node.left,names);
  else if (node.type==='RestElement') bound(node.argument,names);
}
// Text that got longer pushes the rest of its line to the right.
function move(sourcemap,body,moved) {
  const lines = sourcemap.mappings.split(';');
  let line = 0, start = 0;
  let segments, extra;
  function write() {
    if (segments) lines[line] = encode([segments]);
    segments = null;
  }
  for (const [at,width] of moved.sort((a,b)=>a[0]-b[0])) {
    if (at===body.length || body[at]==='\n') continue;
    for (let end = body.indexOf('\n',start); end>=0 && end<at; end = body.indexOf('\n',start)) {
      write();
      start = end+1;
      line++;
    }
    if (!segments) { segments = decode(lines[line] ?? '')[0]; extra = 0; }
    for (const segment of segments) if (segment[0]>=at-start+extra) segment[0] += width;
    extra += width;
  }
  write();
  return {...sourcemap,mappings:lines.join(';')};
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
