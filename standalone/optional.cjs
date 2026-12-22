'use strict';

// Classify source before SWC can move or inline calls. A protected literal is
// optional only if every reference to the same specifier is protected.
function optionalRequests(source,file) {
  if (!/\btry\b/.test(source) || !source.includes('require')) return null;
  const {VISITOR_KEYS,isFunction} = require('@babel/types');
  let root;
  try {
    const ts = /\.[cm]?tsx?$/.test(file);
    const plugins = [ts?'typescript':'flow','decorators-legacy'];
    if (!ts || /x$/.test(file)) plugins.push('jsx');
    root = require('@babel/parser').parse(source,{
      sourceType:'unambiguous',allowReturnOutsideFunction:true,plugins,
    }).program;
  } catch {
    // Unrecognized syntax must not turn a missing dependency into a stub.
    return null;
  }
  const optional = new Set(), required = new Set();
  function walk(node,guarded) {
    if (!node) return;
    if (node.type==='TryStatement') {
      walk(node.block,true);
      walk(node.handler,guarded);
      walk(node.finalizer,guarded);
      return;
    }
    // A closure might be invoked after the surrounding try has returned.
    if (isFunction(node) || node.type==='ClassBody') guarded = false;
    if (node.type==='ImportDeclaration' || node.type==='ExportNamedDeclaration' ||
        node.type==='ExportAllDeclaration') {
      if (node.source) required.add(node.source.value);
    }
    if (node.type==='CallExpression' && node.callee.type==='Identifier' &&
        node.callee.name==='require' && node.arguments.length===1) {
      const arg = node.arguments[0];
      if (arg.type==='StringLiteral') (guarded?optional:required).add(arg.value);
      else if (arg.type==='TemplateLiteral' && !arg.expressions.length)
        (guarded?optional:required).add(arg.quasis[0].value.cooked);
    }
    for (const key of VISITOR_KEYS[node.type] || []) {
      const child = node[key];
      if (Array.isArray(child)) for (const item of child) walk(item,guarded);
      else walk(child,guarded);
    }
  }
  walk(root,false);
  for (const name of required) optional.delete(name);
  return optional;
}

// A virtual module keeps a valid numeric dependency slot for the linker.
// Its factory is lazy and throws on each attempt, like a failed require().
// The module ID tells the runtime that the caller expects this error.
function missingModule(request) {
  const path = '\0rattle:optional:'+request;
  const message = JSON.stringify("Cannot find module '"+request+"'");
  const code = '__d(function(g,r,d,a,m){var e=Error('+message+');e.code="MODULE_NOT_FOUND";e.missing=m.id;throw e});';
  return {path,dependencies:[],output:{code,dependencies:[]}};
}

module.exports = {optionalRequests,missingModule};
