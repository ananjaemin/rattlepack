'use strict';
const path = require('node:path').posix;
const {parseSync} = require('oxc-parser');
const {untag} = require('../standalone/dual.cjs');
const {parseFlow} = require('./flow.cjs');
const {commented,inside} = require('./erase.cjs');

// Metro replaces Platform.OS and Platform.select() before it collects imports,
// so it never looks for a file that only the other platform requires. This
// covers what React Native's Babel preset and Metro's own plugin replace. The
// edits keep the remaining code in place for source maps.
const mentioned = /\bPlatform\b/;
const used = /\.\s*(?:OS|select)\b/;

function parse(source,filename) {
  const ts = /\.[cm]?tsx?$/.test(filename);
  if (ts || !/@flow\b/.test(source)) {
    const {program,errors} = parseSync(filename,source,{lang:!ts ? 'jsx' : filename.endsWith('x') ? 'tsx' : 'ts'});
    if (!errors.length) return program;
    if (ts) return null;
  }
  return parseFlow(source,filename).program;
}

const wrappers = new Set(['ParenthesizedExpression','TSAsExpression','TSSatisfiesExpression',
  'TSNonNullExpression','TSTypeAssertion','TypeCastExpression','AsExpression','AsConstExpression']);
const bare = node=>{ while (wrappers.has(node?.type)) node = node.expression; return node; };
const string = node=>node?.type==='StringLiteral' || node?.type==='Literal' ? node.value : undefined;
const member = node=>node?.type==='MemberExpression' && !node.computed && !node.optional ? node.property.name : undefined;
// A module that is imported and required has a tag on the import.
const request = node=>{ const name = string(node); return name && (untag(name) ?? name); };
const typed = node=>node.importKind==='type' || node.importKind==='typeof';

function children(node) {
  const found = [];
  for (const key in node) {
    if (key==='loc') continue;
    const value = node[key];
    if (Array.isArray(value)) { for (const item of value) if (item?.type) found.push(item); }
    else if (value?.type) found.push(value);
  }
  return found;
}

// Every name a pattern binds or writes, with its key when that is one plain
// property of the value.
function names(node,add,key) {
  switch (node?.type) {
    case 'Identifier': return add(node.name,key);
    case 'ObjectPattern':
      for (const item of node.properties) {
        if (item.type==='RestElement') names(item.argument,add,null);
        else names(item.value,add,key!==undefined || item.computed || item.value.type!=='Identifier' ? null :
          item.key.name ?? string(item.key));
      }
      return;
    case 'ArrayPattern':
      for (const item of node.elements) names(item,add,null);
      return;
    case 'AssignmentPattern': return names(node.left,add,null);
    case 'RestElement': return names(node.argument,add,null);
    case 'ComponentParameter': return names(node.local,add,null);
    case 'TSParameterProperty': return names(node.parameter,add,null);
  }
}

const functions = /^(?:Function(?:Declaration|Expression)|ArrowFunctionExpression|ComponentDeclaration|HookDeclaration|(?:Object|Class|ClassPrivate)Method)$/;
const blocks = /^(?:BlockStatement|StaticBlock|TSModuleBlock|SwitchStatement|CatchClause|For(?:In|Of|)Statement)$/;

const declarations = /^(?:Function|Component|Hook|Class|Enum|TSEnum|TSModule|TSImportEquals)Declaration$/;

function bind(program) {
  const scopes = new Map(), writes = [];
  const open = (parent,fn)=>({parent,fn,names:new Map()});
  const add = (scope,name,binding)=>{
    const known = scope.names.get(name);
    if (known) known.written = true;
    else scope.names.set(name,{top:!scope.parent,...binding});
  };
  const visit = (node,scope)=>{
    if (node.declare) return;
    if (node.type==='ImportDeclaration') {
      for (const spec of node.specifiers) add(scope,spec.local.name,{spec,declaration:node});
      return;
    }
    if (declarations.test(node.type) && node.id?.name) add(scope,node.id.name);
    if (functions.test(node.type)) {
      if (node.type==='FunctionExpression' && node.id) {
        scope = open(scope);
        add(scope,node.id.name);
      }
      scope = open(scope,true);
      for (const param of node.params) names(param,name=>add(scope,name));
    } else if (node.type==='ClassExpression' && node.id) {
      scope = open(scope);
      add(scope,node.id.name);
    } else if (blocks.test(node.type)) {
      scope = open(scope);
      if (node.type==='CatchClause') names(node.param,name=>add(scope,name));
    }
    if (node.type==='VariableDeclaration') {
      let target = scope;
      if (node.kind==='var') while (!target.fn) target = target.parent;
      for (const {id,init} of node.declarations) names(id,(name,key)=>add(target,name,{init,key,scope}));
    } else if (node.type==='AssignmentExpression' || /^For(?:In|Of)Statement$/.test(node.type)) {
      names(node.left,name=>writes.push([name,scope]));
    } else if (node.type==='UpdateExpression') names(node.argument,name=>writes.push([name,scope]));
    scopes.set(node,scope);
    for (const child of children(node)) visit(child,scope);
  };
  visit(program,open(null,true));
  for (const [name,scope] of writes) {
    const binding = lookup(name,scope);
    if (binding) binding.written = true;
  }
  return scopes;
}

function lookup(name,scope) {
  for (; scope; scope = scope.parent) if (scope.names.has(name)) return scope.names.get(name);
}

// React Native's own files import the module by its path.
function own(request,filename) {
  if (!/^\.\.?\//.test(request)) return false;
  const target = path.join(path.dirname(filename),request).replace(/\.[jt]sx?$/,'');
  const root = target.replace(/\/Libraries\/Utilities\/Platform$/,'');
  return root!==target && path.basename(root)==='react-native' && filename.startsWith(root+'/');
}

function matcher(scopes,filename) {
  const required = node=>{
    if (node?.type!=='CallExpression' || node.callee.name!=='require' || lookup('require',scopes.get(node))) return;
    return request(node.arguments[0]);
  };
  const module = name=>name==='react-native' ? name :
    name==='react-native/Libraries/Utilities/Platform' || name && own(name,filename) ? 'file' : null;
  const step = (from,name)=>from==='react-native' && name==='Platform' || from==='file' && name==='default' ? 'platform' : null;

  // What the preset goes by: where a value comes from, whatever its name.
  function origin(node) {
    node = bare(node);
    if (node?.type==='Identifier') {
      const binding = lookup(node.name,scopes.get(node));
      if (!binding) return null;
      if (binding.origin===undefined) {
        binding.origin = null; // ends a cycle
        binding.origin = source(binding);
      }
      return binding.origin;
    }
    const name = member(node);
    return name ? step(origin(node.object),name) : module(required(node));
  }
  function source({spec,declaration,init,key,written}) {
    if (spec) {
      if (typed(spec) || typed(declaration)) return null;
      const from = module(request(declaration.source));
      if (spec.type==='ImportNamespaceSpecifier') return from;
      if (spec.type==='ImportDefaultSpecifier') return from==='react-native' ? from : step(from,'default');
      return step(from,spec.imported.name ?? spec.imported.value);
    }
    if (!init || written) return null;
    return key===undefined ? origin(init) : step(origin(init),key);
  }

  // What Metro goes by: a name nothing in the module redefines further down.
  function called(node,known,requests) {
    node = bare(node);
    if (node?.type!=='Identifier') return requests.includes(required(node));
    const binding = lookup(node.name,scopes.get(node));
    if (known.includes(node.name) && (!binding || binding.top && !binding.spec)) return true;
    return !!binding?.top && binding.key===undefined && requests.includes(required(binding.init));
  }
  return node=>origin(node)==='platform' || called(node,['Platform'],['Platform']) ||
    member(bare(node))==='Platform' && called(bare(node).object,['React','ReactNative'],['React','react-native']);
}

function choose(call,platform) {
  const object = bare(call.arguments[0]);
  if (object?.type!=='ObjectExpression') return;
  const found = new Map();
  for (const item of object.properties) {
    if (!/^(?:Object)?(?:Property|Method)$/.test(item.type) || item.computed || !/^(?:init|method|undefined)$/.test(item.kind)) return;
    const key = item.key.name ?? string(item.key);
    if (typeof key!=='string') return;
    found.set(key,item);
  }
  return {object,item:found.get(platform) ?? found.get('native') ?? found.get('default')};
}

const blank = text=>text.replace(/[^\r\n]/g,' ');
// Puts text at the start of an erased range and takes up its spaces.
const over = (text,erased)=>text+blank(erased).slice(Math.min(text.length,/^ */.exec(blank(erased))[0].length));

// React Native's own files mostly import the module at the top and then compare
// Platform.OS, which takes no parser. Returns null for everything else.
const reactNative = /\/node_modules\/(?:react-native|@react-native\/[\w-]+)\//;
const imports = /^(?:import\s+Platform\s+from\s*'([^'\n]+)';|const\s+Platform\s*=\s*require\('([^'\n]+)'\)\.default;|import\s*\{[\w$\s,]*?(?<=[{,]\s*)Platform\s*,?[\w$\s,]*\}\s*from\s*'react-native';)/gm;
const reads = /^Platform\.[\w$]+(?![\w$]|\s*(?:=(?!=)|[-+*/%&|^?<>]+=|\+\+|--))/;
// What comes before a value, apart from comments on their own lines.
const operand = /(?:[(=?:!{,&|]|(?<!\+)\+|=>|\breturn)$/;
const comments = /(?:\n\s*(?:\/\/|\*|\/\*).*)+$/;
const quoted = /'[^'\\\n]*'/g;

function inlineText(source,filename,platform) {
  if (!reactNative.test(filename) || /\.[cm]?tsx?$/.test(filename) || /\.\s*select\b/.test(source)) return null;
  const found = [...source.matchAll(imports)];
  if (found.length>1) return null;
  const file = found[0]?.[1] ?? found[0]?.[2];
  if (file && !own(file,filename)) return null;
  let output = '', cursor = 0;
  for (const {index} of source.matchAll(/\bPlatform\b/g)) {
    if (index<cursor) continue;
    if (index>=found[0]?.index && index<found[0].index+found[0][0].length) continue;
    const before = source.slice(source.lastIndexOf('\n',index)+1,index);
    if (commented(source,index)) continue;
    if (!found.length || !reads.test(source.slice(index,index+80)) || /['"`]/.test(before.replace(quoted,'')) ||
      !operand.test(source.slice(Math.max(0,index-500),index).trimEnd().replace(comments,'').trimEnd()) || inside(source,index)) return null;
    if (!/^Platform\.OS\b/.test(source.slice(index,index+12))) continue;
    output += source.slice(cursor,index)+over(JSON.stringify(platform),'Platform.OS');
    cursor = index+11;
  }
  return output+source.slice(cursor);
}

// Expo's preset replaces every `Platform` by its name alone.
const named = node=>node.type==='Identifier' && node.name==='Platform';

function inlinePlatform(source,filename,platform,rules={origin:true}) {
  if (!platform || !mentioned.test(source) || !used.test(source)) return source;
  const text = (rules.origin || rules.name) && inlineText(source,filename,platform);
  if (typeof text==='string') return text;
  let program;
  // The compiler reports syntax errors with their place in the file.
  try { program = parse(source,filename); } catch { return source; }
  if (!program) return source;
  const scopes = bind(program), known = rules.origin && matcher(scopes,filename);
  const isPlatform = node=>rules.name && named(node) || !!known && known(node);
  const edits = [], kept = new Set();
  const ts = /\.[cm]?tsx?$/.test(filename);
  const edit = (start,end,text)=>edits.push({start,end,text:over(text,source.slice(start,end))});

  // TypeScript drops an import nothing uses. Babel decides that before it
  // inlines, so the module of a value that is gone now still runs.
  function drop(node) {
    if (!ts || /^TS/.test(node.type) && !wrappers.has(node.type)) return;
    if (node.type==='Identifier') {
      const binding = lookup(node.name,scopes.get(node));
      if (binding?.spec && !typed(binding.spec) && !typed(binding.declaration)) kept.add(binding.declaration);
    }
    for (const child of children(node)) if (child!==node.property || node.computed) drop(child);
  }

  let statement;
  function visit(node,written) {
    if (node.type==='ImportDeclaration') return;
    if (node.type==='ExpressionStatement') statement = node;
    if (member(node)==='OS' && !written && isPlatform(node.object)) {
      drop(node.object);
      return edit(node.start,node.end,JSON.stringify(platform));
    }
    const callee = node.type==='CallExpression' && !node.optional && bare(node.callee);
    const choice = callee && member(callee)==='select' && isPlatform(callee.object) && choose(node,platform);
    if (choice) {
      const {object,item} = choice;
      drop(callee.object);
      for (const other of object.properties) if (other!==item) drop(other.value ?? other);
      if (!item) return edit(node.start,node.end,'undefined');
      const method = item.method || item.type==='ObjectMethod';
      const value = item.value ?? {...item,start:item.key.end};
      const {async,generator} = value;
      // Without a semicolon, a parenthesis would continue the line before.
      const first = statement?.start===node.start;
      edit(node.start,value.start,(first?'{(':'(')+(method ? (async?'async ':'')+'function'+(generator?'*':'')+' ' : ''));
      edit(value.end,node.end,')');
      if (first) edits.push({start:statement.end,end:statement.end,text:'}'});
      return visit(item.value ?? item);
    }
    for (const child of children(node)) visit(child,target(node,child,written));
  }
  visit(program);
  for (const {end,source:{value}} of kept) edits.push({start:end,end,text:';import'+JSON.stringify(value)+';'});

  let output = '', at = 0;
  for (const {start,end,text} of edits.sort((a,b)=>a.start-b.start || a.end-b.end)) {
    output += source.slice(at,start)+text;
    at = end;
  }
  return output+source.slice(at);
}

// Whether a child of this node is assigned to rather than read.
function target(node,child,written) {
  switch (node.type) {
    case 'AssignmentExpression':
    case 'ForInStatement':
    case 'ForOfStatement': return child===node.left;
    case 'UpdateExpression':
    case 'ArrayPattern':
    case 'ObjectPattern': return true;
    case 'UnaryExpression': return node.operator==='delete';
    case 'Property':
    case 'ObjectProperty': return written && child===node.value;
    case 'AssignmentPattern': return written && child===node.left;
    case 'RestElement': return written;
    default: return written && wrappers.has(node.type);
  }
}
module.exports = {inlinePlatform,inlineText};
