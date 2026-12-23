'use strict';

function literal(node) {
  if (node?.type === 'StringLiteral' || node?.type === 'Literal') {
    return typeof node.value === 'string' ? node.value : null;
  }
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) {
    const quasi = node.quasis[0];
    return quasi.value?.cooked ?? quasi.cooked;
  }
  if (node?.type === 'BinaryExpression' && node.operator === '+') {
    const left = literal(node.left), right = literal(node.right);
    return left == null || right == null ? null : left + right;
  }
  return null;
}

const modes = ['sync','eager','lazy','lazy-once'];

// Minifiers write void 0 for undefined and !0 for true.
function omitted(node) {
  return !node || node.type === 'Identifier' && node.name === 'undefined' ||
    node.type === 'UnaryExpression' && node.operator === 'void';
}

function flag(node) {
  if (typeof node.value === 'boolean') return node.value;
  if (node.type === 'UnaryExpression' && node.operator === '!' && typeof node.argument.value === 'number') return !node.argument.value;
}

// New syntax is lowered to new RegExp("pattern", "flags").
function regexp(node) {
  if (node.type === 'RegExpLiteral') return [node.pattern, node.flags];
  if (node.type !== 'NewExpression' || node.callee.name !== 'RegExp') return null;
  const [pattern, flags] = node.arguments;
  const parts = [literal(pattern), flags ? literal(flags) : ''];
  return parts.includes(null) ? null : parts;
}

// The arguments of require.context, or what is wrong with them. The defaults
// are Metro's.
function contextOf([directory, recursive, filter, mode, extra]) {
  const context = {directory: literal(directory), recursive: true, pattern: '.*', flags: '', mode: 'sync'};
  if (context.directory == null)
    return {problem: 'require.context needs one directory that is known at build time, such as require.context("./files")'};
  if (!omitted(recursive)) {
    context.recursive = flag(recursive);
    if (context.recursive === undefined) return {problem: 'require.context needs true or false as its second argument'};
  }
  if (!omitted(filter)) {
    const parts = regexp(filter);
    if (!parts) return {problem: 'require.context needs a regular expression literal as its third argument'};
    [context.pattern, context.flags] = parts;
  }
  if (!omitted(mode)) {
    context.mode = literal(mode);
    if (!modes.includes(context.mode)) return {problem: 'require.context needs one of ' + modes.join(', ') + ' as its fourth argument'};
  }
  return extra ? {problem: 'require.context takes four arguments at most'} : {context};
}

function typeOnly(kind) {
  return kind === 'type' || kind === 'typeof';
}

function bindsRequire(node) {
  switch (node?.type) {
    case 'Identifier': return node.name === 'require';
    case 'ObjectPattern': return node.properties.some(bindsRequire);
    case 'ArrayPattern': return node.elements.some(bindsRequire);
    case 'Property':
    case 'ObjectProperty': return bindsRequire(node.value);
    case 'ComponentParameter': return bindsRequire(node.local);
    case 'AssignmentPattern': return bindsRequire(node.left);
    case 'RestElement': return bindsRequire(node.argument);
    default: return false;
  }
}

// The pinned Hermes parser exposes its Flow AST before ESTree conversion.
// Its generated child-key table matches raw fields (including Flow nodes).
let parserKeys;
function hermesKeys() {
  if (!parserKeys) {
    const {HERMES_AST_VISITOR_KEYS} = require('hermes-parser/dist/generated/ParserVisitorKeys');
    // Raw visitor keys can reverse lexical order (for example, alternate
    // before consequent). Keep ESTree traversal order and append raw-only keys.
    const estree = require('hermes-parser/dist/generated/ESTreeVisitorKeys');
    parserKeys = Object.fromEntries(Object.entries(HERMES_AST_VISITOR_KEYS)
      .map(([type, fields]) => [type, [...new Set([...(estree[type] ?? []), ...Object.keys(fields)])]]));
  }
  return parserKeys;
}

// Calls whose module is unknown until they run are added to `computed`, and the
// position of every other request to `positions`. Valid require.context calls go
// to `contexts`.
function extract(source, filename, computed, positions, contexts) {
  if (/\.json$/i.test(filename)) return [];
  let root, keys;
  if (/\.[cm]?tsx?$/i.test(filename)) {
    const plugins = ['typescript', 'decorators-legacy'];
    if (/x$/i.test(filename)) plugins.push('jsx');
    root = require('@babel/parser').parse(source, {
      sourceFilename: filename, sourceType: 'unambiguous', plugins,
      createImportExpressions: true, attachComment: false,
    }).program;
  } else {
    keys = hermesKeys();
    root = require('hermes-parser/dist/HermesParser').parse(source, {
      flow: 'all', sourceFilename: filename, allowReturnOutsideFunction: true,
      enableExperimentalComponentSyntax: true, enableExperimentalFlowMatchSyntax: true,
      enableExperimentalFlowRecordSyntax: true, tokens: false,
    });
  }

  const edges = [];
  const scopes = [];
  const free = scope => {
    for (; scope; scope = scope.parent) if (scope.bound) return false;
    return true;
  };
  const unknown = [], known = [];
  function add(node, mode, async, scope, call, weak) {
    const request = literal(node);
    if (request == null) {
      const kind = async ? 'import()' : weak ? 'require.resolveWeak' : 'require()';
      if (call) unknown.push({scope, kind, ...call.loc.start});
      return;
    }
    positions?.push({request, ...node.loc.start});
    edges.push(weak ? {request, mode, async, weak} : {request, mode, async});
    scopes.push(scope);
  }

  function walk(node, scope) {
    if (!node?.type) return;
    switch (node.type) {
      case 'ImportDeclaration':
      case 'ExportNamedDeclaration':
      case 'ExportAllDeclaration':
        if (typeOnly(node.importKind) || typeOnly(node.exportKind)) return;
        if (node.specifiers?.length && node.specifiers.every(
          s => typeOnly(s.importKind) || typeOnly(s.exportKind))) return;
        if (node.type === 'ImportDeclaration' && node.specifiers.some(
          s => !typeOnly(s.importKind) && bindsRequire(s.local))) scope.bound = true;
        if (node.source) add(node.source, 'import', false);
        if (node.declaration) walk(node.declaration, scope);
        return;
      case 'TSImportEqualsDeclaration':
        if (!typeOnly(node.importKind)) {
          if (bindsRequire(node.id)) scope.bound = true;
          add(node.moduleReference.expression, 'require', false);
        }
        return;
      case 'ImportExpression':
        add(node.source, 'import', true, undefined, node);
        break;
      case 'CallExpression':
        if (node.callee.type === 'Identifier' && node.callee.name === 'require') {
          add(node.arguments.length === 1 ? node.arguments[0] : null, 'require', false, scope, node);
        } else if (node.callee.type === 'MemberExpression' && !node.callee.computed &&
            node.callee.object.name === 'require' &&
            /^(context|resolveWeak|unstable_importMaybeSync)$/.test(node.callee.property.name)) {
          if (node.callee.property.name === 'resolveWeak') {
            add(node.arguments.length === 1 ? node.arguments[0] : null, 'require', false, scope, node, true);
          } else if (node.callee.property.name === 'context') {
            const {context, problem} = contextOf(node.arguments);
            if (problem) unknown.push({scope, kind: 'require.context', problem, ...node.loc.start});
            else known.push({scope, context, start: node.start ?? node.loc.rangeStart, end: node.end ?? node.loc.rangeEnd});
          } else unknown.push({scope, kind: 'require.' + node.callee.property.name, ...node.loc.start});
        }
        break;
      case 'FunctionDeclaration':
      case 'ComponentDeclaration':
      case 'HookDeclaration':
      case 'ArrowFunctionExpression':
      case 'FunctionExpression':
      case 'ObjectMethod':
      case 'ClassMethod':
      case 'ClassPrivateMethod':
        if (node.type.endsWith('Declaration') && bindsRequire(node.id)) scope.bound = true;
        scope = {parent: scope, fn: true, bound: bindsRequire(node.id) || node.params.some(bindsRequire)};
        break;
      case 'BlockStatement':
      case 'ForStatement':
      case 'ForOfStatement':
      case 'ForInStatement':
      case 'CatchClause':
        scope = {parent: scope, bound: bindsRequire(node.param)};
        break;
      case 'VariableDeclaration': {
        let target = scope;
        if (node.kind === 'var') while (!target.fn) target = target.parent;
        if (!node.declare && node.declarations.some(d => bindsRequire(d.id))) target.bound = true;
        break;
      }
      case 'ClassDeclaration':
        if (!node.declare && bindsRequire(node.id)) scope.bound = true;
        break;
    }
    for (const key of keys?.[node.type] ?? Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) {
        for (const item of value) if (item?.type) walk(item, scope);
      } else if (value?.type) walk(value, scope);
    }
  }

  walk(root, {fn: true, bound: false});
  // Delay filtering so declarations later in the same lexical scope count.
  computed?.push(...unknown.filter(call => free(call.scope)));
  contexts?.push(...known.filter(call => free(call.scope)));
  return edges.filter((_, i) => free(scopes[i]));
}

module.exports = {extract};
