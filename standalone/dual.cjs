'use strict';
const {encode,decode} = require('@jridgewell/sourcemap-codec');
const {weakCall} = require('../transform/calls.cjs');

// SWC turns imports into require calls, so one specifier used both ways would
// end up as a single dependency. Tag the import side until the slots are
// assigned. The tag never reaches the resolver.
const TAG = '#rattle:import';

function text(node) {
  if (typeof node?.value==='string') return node.value;
  if (node?.type==='TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
  if (node?.type==='BinaryExpression' && node.operator==='+') {
    const left = text(node.left), right = text(node.right);
    if (left!==undefined && right!==undefined) return left+right;
  }
}

// Flow and component syntax is missing from Babel's visitor keys. Scan every
// field so that an unfamiliar node cannot hide a call.
function references(root) {
  const imports = [], requires = new Set();
  const queue = [root];
  for (const node of queue) {
    if (/^(Import|Export)(Named|All)?Declaration$/.test(node.type)) imports.push(node.source);
    else if (node.type==='ImportExpression') imports.push(node.source);
    else if (node.type==='TSExternalModuleReference') requires.add(text(node.expression));
    else if (node.type==='CallExpression') {
      if (node.callee.type==='Import') imports.push(node.arguments[0]);
      else if (node.callee.name==='require' || weakCall(node)) requires.add(text(node.arguments[0]));
    }
    for (const value of Object.values(node)) {
      for (const item of Array.isArray(value) ? value : [value]) {
        if (typeof item?.type==='string') queue.push(item);
      }
    }
  }
  return {imports:imports.filter(node=>text(node)!==undefined),requires};
}

function parse(source,file) {
  if (!/\.[cm]?tsx?$/.test(file))
    return require('hermes-parser').parse(source,{sourceFilename:file,babel:true,flow:'all'});
  const plugins = ['typescript','decorators-legacy'];
  if (/x$/.test(file)) plugins.push('jsx');
  return require('@babel/parser').parse(source,{sourceType:'unambiguous',plugins});
}

function separate(source,file) {
  const {imports,requires} = references(parse(source,file).program);
  const ends = imports.filter(node=>requires.has(text(node))).map(node=>node.end-1).sort((a,b)=>a-b);
  if (!ends.length || ends.some(end=>!/['"`]/.test(source[end])))
    throw Error('Cannot separate import and require of the same package');
  const edits = new Map();
  let tagged = '', cursor = 0;
  for (const end of ends) {
    tagged += source.slice(cursor,end)+TAG;
    cursor = end;
    const before = source.slice(0,end).split(/\r\n|[\n\r\u2028\u2029]/);
    const line = before.length-1;
    if (!edits.has(line)) edits.set(line,[]);
    edits.get(line).push(before[line].length);
  }
  tagged += source.slice(cursor);
  // Undo the tags in original columns, from left to right on each line.
  function restore(map) {
    const mappings = decode(map.mappings);
    for (const line of mappings) for (const segment of line) {
      if (segment.length<4) continue;
      for (const column of edits.get(segment[2]) ?? []) {
        if (segment[3]>column) segment[3] = Math.max(column,segment[3]-TAG.length);
      }
    }
    return {...map,mappings:encode(mappings)};
  }
  return {source:tagged,restore};
}

// SWC loses the name of import(`name`) and import('na'+'me'). A string of the
// same width keeps columns.
function quote(source,file) {
  let result = source;
  for (const node of references(parse(source,file).program).imports) {
    const {start,end} = node;
    const name = JSON.stringify(text(node));
    if (/Literal$/.test(node.type) && node.type!=='TemplateLiteral') continue;
    if (/[\n\r]/.test(source.slice(start,end)) || name.length>end-start) continue;
    result = result.slice(0,start)+name.padEnd(end-start)+result.slice(end);
  }
  return result;
}

function untag(name) {
  return name.endsWith(TAG) ? name.slice(0,-TAG.length) : null;
}
module.exports = {TAG,quote,references,separate,text,untag};
