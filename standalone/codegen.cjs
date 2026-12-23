'use strict';
const path = require('node:path');
const {parseFlow} = require('../transform/flow.cjs');

// Bridgeless React Native has no view managers to ask at run time, so native
// events and props only work when view configs are generated at build time.
// This mirrors @react-native/babel-plugin-codegen for the SWC path.
function calls(node,name) {
  if (['TypeCastExpression','AsExpression','TSAsExpression'].includes(node?.type)) node = node.expression;
  return node?.type==='CallExpression' && node.callee.name===name;
}

function viewConfig(source,filename,codegen) {
  const typescript = filename.endsWith('.ts');
  if (!typescript && !filename.endsWith('.js'))
    throw Error('Native component specs must be .js or .ts files: '+filename);
  if (!codegen) throw Error('Cannot find @react-native/codegen for '+filename);
  const load = name=>require(path.join(codegen,'lib',name));
  const parser = typescript ? new (load('parsers/typescript/parser').TypeScriptParser)() :
    new (load('parsers/flow/parser').FlowParser)();
  return load('generators/RNCodegen').generateViewConfig({
    libraryName:path.basename(filename).replace(/NativeComponent\.(js|ts)$/,''),
    schema:parser.parseString(source),
  });
}

// Other files only mention the name.
const spec = /\bexport\s+default\b(?:[\s(]|\/\*(?:[^*]|\*(?!\/))*\*\/|\/\/.*\n)*\bcodegenNativeComponent\b/;

// Returns an AST with the generated config, or null for any other module.
function expand(source,filename,codegen) {
  if (!spec.test(source)) return null;
  const babel = require('@babel/parser');
  const ast = /\.[cm]?tsx?$/.test(filename) ?
    babel.parse(source,{sourceType:'module',plugins:filename.endsWith('x') ? ['typescript','jsx'] : ['typescript']}) :
    parseFlow(source,filename);
  const {body} = ast.program;
  const target = body.find(node=>node.type==='ExportDefaultDeclaration' &&
    calls(node.declaration,'codegenNativeComponent'));
  if (!target) return null;
  const generated = babel.parse(viewConfig(source,filename,codegen),{sourceType:'module',attachComment:false});
  // Errors in generated code should point at the spec's default export.
  require('@babel/types').traverseFast(generated,node=>{
    node.loc = target.loc;
    node.start = target.start;
    node.end = target.end;
  });
  ast.program.body = body.flatMap(node=>{
    if (node===target) return generated.program.body;
    const commands = node.type==='ExportNamedDeclaration' &&
      calls(node.declaration?.declarations?.[0]?.init,'codegenNativeCommands');
    return commands ? [] : [node];
  });
  return ast;
}
module.exports = {expand,spec};
