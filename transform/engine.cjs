'use strict';

const swc = require('@swc/core');
const {parseSync,Visitor} = require('oxc-parser');
const {decode} = require('@jridgewell/sourcemap-codec');
const {extract} = require('../graph/extract.cjs');
const {es2018,es2020,assumptions,commonjs,compress} = require('./target.cjs');
const {check,contexts,weakCall} = require('./calls.cjs');
const {joinAttributes} = require('./attributes.cjs');
const {inlinePlatform} = require('./platform.cjs');
const {called} = require('./erase.cjs');

// Static module metadata avoids materializing the TypeScript AST for the
// common ESM case. Keep the scope-aware extractor for handwritten CommonJS.
function importModes(source, filename) {
  const modes = new Map();
  if (/\brequire\b|\\u/.test(source)) {
    for (const edge of extract(source, filename)) {
      if (edge.async || (modes.has(edge.request) && modes.get(edge.request) !== edge.mode)) return null;
      modes.set(edge.request,edge.mode);
    }
  } else {
    const parsed = parseSync(filename,source,{lang:language(filename)});
    if (parsed.errors.length) {
      if (language(filename)==='jsx') return null; // Unmarked Flow may still be valid for Metro.
      const [{message,labels,codeframe}] = parsed.errors;
      const at = labels[0] ? source.slice(0,labels[0].start).split('\n') : null;
      throw new SyntaxError(filename + (at ? ':'+at.length+':'+(at.at(-1).length+1) : '') + ' ' + message +
        (codeframe ? '\n'+codeframe.trimEnd() : ''));
    }
    const {staticImports, staticExports, dynamicImports, importMetas} = parsed.module;
    if (dynamicImports.length || importMetas.length) return null;
    for (const item of staticImports) modes.set(item.moduleRequest.value,'import');
    for (const item of staticExports) {
      for (const spec of item.entries) if (spec.moduleRequest) modes.set(spec.moduleRequest.value,'import');
    }
  }
  return modes;
}

function language(file) {
  return file.endsWith('.tsx') ? 'tsx' : file.endsWith('.ts') ? 'ts' : 'jsx';
}

function emittedNames(code,handwritten,parsed) {
  if (!code.includes('require')) return [];
  if (handwritten) return [...new Set(extract(code,'output.js').map(edge=>edge.request))];
  const known = !parsed && called(code);
  if (known) return [...known];
  return parsedNames(parsed ?? parseSync('output.js',code));
}

function parsedNames(parsed) {
  if (parsed.errors.length) throw Error(parsed.errors[0].message);
  const names = new Set();
  new Visitor({CallExpression(node) {
    if ((node.callee.type === 'Identifier' && node.callee.name === 'require' || weakCall(node)) &&
        typeof node.arguments[0]?.value === 'string') names.add(node.arguments[0].value);
  }}).visit(parsed.program);
  return [...names];
}

async function compile(source, filename, {dev = false, minify = false, sourcemap = true, compact, platform} = {}) {
  if (!/\.[jt]sx?$/.test(filename) || /(^|[/\\])node_modules[/\\]/.test(filename) ||
      /@flow\b|\bcodegenNativeComponent\b|\brequire\s*\.\s*resolve|\bimport\s*\(|\bimport\s*\.\s*meta/.test(source)) return null;
  const modes = importModes(source,filename);
  if (!modes) return null;
  const lang = language(filename);
  const result = swc.transformSync(inlinePlatform(joinAttributes(source,filename),filename,platform), {
    filename, swcrc:false, configFile:false, sourceMaps:sourcemap, inputSourceMap:false, inlineSourcesContent:false,
    minify, isModule:'unknown',module:commonjs, env:dev ? es2018 : es2020,
    jsc:{
      assumptions,
      parser:lang === 'jsx' ? {syntax:'ecmascript',jsx:true} : {syntax:'typescript',tsx:lang==='tsx'},
      transform:{
        react:{runtime:'automatic',development:dev,refresh:dev},
        optimizer:{simplify:!dev && !minify,globals:{vars:{__DEV__:String(dev),
          'process.env.NODE_ENV':JSON.stringify(dev ? 'development' : 'production')}}},
      },
      minify:minify ? {compress,mangle:true} : undefined,externalHelpers:!!compact,
    },
  });
  check(result.code, source, filename);
  return wrap(result.code, modes, result.map ? JSON.parse(result.map) : undefined,/\brequire\b|\\u/.test(source),compact);
}

function wrap(source,modes,sourcemap,handwritten=false,compact) {
  const {code:body,found} = contexts(source);
  // Dependency collection and slot rewriting walk the same emitted JS.
  const parsed = compact && !handwritten && body.includes('require') ? parseSync('output.js',body) : null;
  const names = emittedNames(body,handwritten,parsed);
  const dependencies = names.map(name => {
    const context = found.get(name);
    if (context) return {name, data:{key:JSON.stringify([context.directory,false,context]), context}};
    const isESMImport = modes.get(name) === 'import';
    return {name, data:{key:JSON.stringify([name,isESMImport]), asyncType:null, isESMImport, locs:[]}};
  });
  // Compact factories cannot see their own dependency IDs.
  const weak = /\brequire\s*\.\s*resolveWeak\b/.test(body);
  if (compact && !weak) {
    const optimized = compact(body,dependencies,sourcemap,parsed);
    if (optimized) return optimized;
  }
  // Keep generated locations intact. The adapter translates specifiers into
  // Metro's numeric dependency slots without editing the transformed body.
  const dispatch = (before,after) => '(name){switch(name){' + names.map((name,i) =>
    'case ' + JSON.stringify(name) + ':return ' + before + 'ids[' + i + ']' + after + ';').join('') +
    'default:throw Error("Unknown dependency "+name)}}';
  const prefix = '__d(function(global,load,_default,_all,module,exports,ids){' +
    'function require' + dispatch('load(',')') +
    (weak ? 'require.resolveWeak=function' + dispatch('','') + ';' : '') +
    '(function(require,module,exports){\n';
  const code = prefix + body + '\n})(require,module,exports);\n});';
  return {code, dependencies, sourcemap};
}

module.exports = {compile, decode, wrap, importModes, parsedNames};
