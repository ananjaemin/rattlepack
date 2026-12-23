'use strict';
const swc = require('@swc/core');
const {expand} = require('./codegen.cjs');
const {joinAttributes} = require('../transform/attributes.cjs');
const {inlinePlatform} = require('../transform/platform.cjs');
const {es2018,es2020,assumptions,commonjs,compress} = require('../transform/target.cjs');

function lowerEnums(ast) {
  const t = require('@babel/types');
  for (const stmt of ast.program.body) {
    const decl = stmt.declaration || stmt;
    if (decl.type !== 'EnumDeclaration') continue;
    const members = decl.body.members.map(member => t.objectProperty(member.id,
      member.init ?? (decl.body.type==='EnumSymbolBody'
        ? t.callExpression(t.identifier('Symbol'),[t.stringLiteral(member.id.name)])
        : t.stringLiteral(member.id.name))));
    const runtime = t.callExpression(t.identifier('require'),[t.stringLiteral('flow-enums-runtime')]);
    const value = t.callExpression(runtime,[t.objectExpression(members)]);
    const replacement = t.variableDeclaration('const',[t.variableDeclarator(decl.id,value)]);
    if (stmt.declaration) stmt.declaration = replacement;
    else Object.assign(stmt,replacement);
  }
}

// Type names in braces are the one import SWC cannot erase while it keeps
// unused values: it would still load the module.
const typed = /\bimport\s*\{\s*type(?:of)?\s/;
const erased = node=>node.type==='ImportDeclaration' && node.specifiers.length>0 &&
  node.specifiers.every(item=>item.importKind==='type' || item.importKind==='typeof');

function eraseTypeImports(source,filename) {
  if (!typed.test(source)) return source;
  const {program} = require('hermes-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true});
  for (const node of program.body.filter(erased)) {
    const blank = source.slice(node.start,node.end).replace(/[^\r\n]/g,' ');
    source = source.slice(0,node.start)+blank+source.slice(node.end);
  }
  return source;
}

// Babel's Flow and TypeScript plugins leave out class fields without a value.
function dropFields(source,filename) {
  const ts = /\.tsx?$/.test(filename);
  const program = ts ? require('oxc-parser').parseSync(filename,source,{lang:filename.endsWith('x') ? 'tsx' : 'ts'}).program :
    require('hermes-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true}).program;
  const visit = node=>{
    if (/^(?:ClassProperty|PropertyDefinition)$/.test(node.type) && !node.value && !node.decorators?.length && node.key.type!=='PrivateIdentifier') {
      source = source.slice(0,node.start)+';'+source.slice(node.start+1,node.end).replace(/[^\r\n]/g,' ')+source.slice(node.end);
    }
    for (const key in node) {
      const value = key!=='loc' && node[key];
      if (Array.isArray(value)) { for (const item of value) if (item?.type) visit(item); }
      else if (value?.type) visit(value);
    }
  };
  visit(program);
  return source;
}
const emptyField = /\b_define_property(?:\._)?\(\w+,[^\n]*, void 0\)/;

// `plain` describes the project's Babel configuration when it has nothing to do
// in this file.
function transformVendor(source,filename,{dev,minify,sourcemap,codegen,platform,plain,inputMap}) {
  const ts = !plain?.erased && /\.tsx?$/.test(filename);
  source = inlinePlatform(joinAttributes(source,filename),filename,platform,plain?.platform);
  const opts = {
    // A map the package ships describes its own sources, not this file.
    filename,configFile:false,swcrc:false,sourceMaps:sourcemap,inputSourceMap:sourcemap && inputMap ? JSON.stringify(inputMap) : false,inlineSourcesContent:false,
    // A script keeps what strict mode forbids, such as octal numbers. SWC only
    // follows import() in modules.
    isModule:/\bimport\s*\(/.test(source) || 'unknown',module:commonjs,minify,env:dev && !plain ? es2018 : es2020,
    jsc:{
      assumptions:plain && !plain.looseFields ? undefined : assumptions,
      parser:ts ? {syntax:'typescript',tsx:filename.endsWith('.tsx')} :
        // Babel only reads f<T>(x) as Flow in Expo's files with the pragma. Types
        // that need none go through the Hermes parser below.
        plain && !plain.flow ? {syntax:'ecmascript',jsx:true} : {syntax:'flow',all:true,jsx:true},
      externalHelpers:!dev && !filename.includes('/@swc/helpers/'),
      // Flow only erases imports marked as types. An unused value import still
      // runs its module, as it does in Metro. Hermes release builds skip
      // minification but must still lose dev-only modules.
      transform:{react:{runtime:'automatic'},verbatimModuleSyntax:!ts,optimizer:{simplify:!dev && !minify,globals:{vars:{
        __DEV__:String(dev),'process.env.NODE_ENV':JSON.stringify(dev?'development':'production'),
      }}}},
      minify:minify?{compress:{...compress,toplevel:true},mangle:{toplevel:true}}:undefined,
    },
  };
  let ast = expand(source,filename,codegen);
  let result;
  try { if (!ast) result = swc.transformSync(ts ? source : eraseTypeImports(source,filename),opts); }
  catch (error) {
    if (ts) throw error;
    // Hermes lowers Flow component/hook declarations to ordinary functions.
    ast = require('hermes-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true});
  }
  if (ast) {
    lowerEnums(ast);
    if (!ts) ast.program.body = ast.program.body.filter(node=>!erased(node));
    // Hermes accepts literal '>' and '}' in JSX text. SWC needs entities.
    require('@babel/types').traverseFast(ast,node=>{
      if (node.type==='JSXText' && /[>}]/.test(node.value)) {
        const raw = node.extra?.raw ?? node.value.replaceAll('&','&amp;');
        node.extra = {rawValue:node.value,raw:raw.replaceAll('>','&gt;').replaceAll('}','&#125;')};
      }
    });
    const lowered = require('@babel/generator').default(ast,{sourceMaps:sourcemap,sourceFileName:filename,inputSourceMap:sourcemap ? inputMap : undefined},source);
    result = swc.transformSync(lowered.code,{...opts,inputSourceMap:sourcemap?JSON.stringify(lowered.map):false});
  }
  if (plain && !plain.looseFields && emptyField.test(result.code)) {
    const rest = dropFields(source,filename);
    if (rest!==source) return transformVendor(rest,filename,{dev,minify,sourcemap,codegen,platform,plain,inputMap});
  }
  return {code:result.code,sourcemap:result.map ? JSON.parse(result.map):undefined};
}
module.exports = {transformVendor};
