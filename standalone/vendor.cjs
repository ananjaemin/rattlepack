'use strict';
const swc = require('@swc/core');

// The standalone socket owns updates. The native bridge still calls these
// methods during bootstrap even when the Metro client is not installed.
const bridge = 'const noop=function(){};module.exports={__esModule:true,default:{setup:noop,enable:noop,disable:noop,registerBundle:noop,log:noop}};';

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

function transformVendor(source,filename,{dev,minify,sourcemap}) {
  if (filename.endsWith('/react-native/Libraries/Utilities/HMRClient.js')) return {code:bridge};
  const ts = /\.tsx?$/.test(filename);
  const opts = {
    filename,configFile:false,swcrc:false,sourceMaps:sourcemap,inlineSourcesContent:false,
    module:{type:'commonjs'},minify,
    jsc:{
      parser:ts ? {syntax:'typescript',tsx:filename.endsWith('.tsx')} :
        {syntax:'flow',all:true,jsx:true},
      target:minify && !dev ? 'es2020' : 'es2018',externalHelpers:minify && !dev && !filename.includes('/@swc/helpers/'),
      transform:{react:{runtime:'automatic'},optimizer:{globals:{vars:{
        __DEV__:String(dev),'process.env.NODE_ENV':JSON.stringify(dev?'development':'production'),
      }}}},
      minify:minify?{compress:true,mangle:true}:undefined,
    },
  };
  let result;
  try { result = swc.transformSync(source,opts); }
  catch (error) {
    if (ts) throw error;
    // Hermes lowers Flow component/hook declarations to ordinary functions.
    const ast = require('hermes-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true});
    lowerEnums(ast);
    // Hermes accepts literal '>' and '}' in JSX text. SWC needs entities.
    require('@babel/types').traverseFast(ast,node=>{
      if (node.type==='JSXText' && /[>}]/.test(node.value)) {
        const raw = node.extra?.raw ?? node.value.replaceAll('&','&amp;');
        node.extra = {rawValue:node.value,raw:raw.replaceAll('>','&gt;').replaceAll('}','&#125;')};
      }
    });
    const lowered = require('@babel/generator').default(ast,{sourceMaps:sourcemap,sourceFileName:filename},source);
    result = swc.transformSync(lowered.code,{...opts,inputSourceMap:sourcemap?JSON.stringify(lowered.map):false});
  }
  return {code:result.code,sourcemap:result.map ? JSON.parse(result.map):undefined};
}
module.exports = {transformVendor};
