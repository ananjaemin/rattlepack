'use strict';

// Loading Flow's parser and printing its tree takes longer than everything else
// a file needs. These read the two most common reasons for it off the text, and
// leave what they are not sure about to the parser.

const blank = text=>text.replace(/[^\r\n]/g,' ');

// A line of a template can look like any statement.
function inside(source,at) {
  let open = false;
  for (let tick = source.indexOf('`'); tick>=0 && tick<at; tick = source.indexOf('`',tick+1)) open = !open;
  return open;
}

// Whether the line starts as a comment.
const commented = (source,at)=>/^\s*(?:\*|\/\/)/.test(source.slice(source.lastIndexOf('\n',at)+1,at));

// Type names in braces are the one import SWC cannot erase while it keeps
// unused values: it would still load the module.
const typed = /\bimport\s*\{\s*type(?:of)?\s/g;
const statement = /import\s*\{([\w$\s,]*)\}\s*from\s*(?:'[^'\\\r\n]*'|"[^"\\\r\n]*");/y;
const typeName = /^\s*type(?:of)?\s+(?!as\b)[\w$]+(?:\s+as\s+[\w$]+)?\s*$/;
const anyName = /^\s*(?:type(?:of)?\s+)?(?!(?:type|typeof|as)\b)[\w$]+(?:\s+as\s+(?!as\b)[\w$]+)?\s*$/;

// Returns null when only the parser can tell.
function eraseTypeImports(source) {
  let result = '', cursor = 0;
  for (const {index} of source.matchAll(typed)) {
    statement.lastIndex = index;
    const found = statement.exec(source);
    if (!found || index && source[index-1]!=='\n' || inside(source,index)) return null;
    const names = found[1].replace(/,\s*$/,'').split(',');
    if (names.every(name=>typeName.test(name))) {
      result += source.slice(cursor,index)+blank(found[0]);
      cursor = index+found[0].length;
    } else if (!names.every(name=>anyName.test(name))) return null;
  }
  return result+source.slice(cursor);
}

// SWC does not know the type of a component, `component(name: string)`. The word
// can also be the name of a function, so only what comes before it on the line,
// or on the line above, shows a type.
const component = /\bcomponent\s*[(<]/g;
const before = /^(?:(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*:|(?:export\s+)?(?:opaque\s+)?type\s+[\w$]+\b[^'"`/]*=|>\s*=|(?:export\s+default|(?:export\s+)?(?:const|let|var)\s+[\w$]+\s*=)\s+[\w$]+\s+as)\s*$/;
// Comments and strings can hold brackets, and so does an arrow.
const token = /\/\*[\s\S]*?\*\/|\/\/.*|'(?:[^'\\\r\n]|\\.)*'|"(?:[^"\\\r\n]|\\.)*"|=>|[()<>{}[\]'"`/]/g;
const closing = {'(':')','<':'>','{':'}','[':']'};

function end(source,at) {
  const open = [];
  for (const {index,0:text} of source.slice(at).matchAll(token)) {
    if (text.length>1) continue;
    if (closing[text]) open.push(closing[text]);
    else if (open.pop()!==text) return;
    // Names of types come before the properties.
    const next = at+index+1;
    if (!open.length && text===')') return next;
    if (!open.length && !/^\s*\(/.test(source.slice(next,next+80))) return;
  }
}

function eraseComponentTypes(source) {
  let result = '', cursor = 0;
  for (const {index,0:{length}} of source.matchAll(component)) {
    if (index<cursor) continue;
    let line = source.lastIndexOf('\n',index-1)+1;
    if (line && !source.slice(line,index).trim()) line = source.lastIndexOf('\n',line-2)+1;
    if (!before.test(source.slice(line,index)) || inside(source,index)) continue;
    const stop = end(source,index+length-1);
    if (!stop || /^\s*renders\b/.test(source.slice(stop,stop+200))) continue;
    result += source.slice(cursor,index)+'any'+blank(source.slice(index+3,stop));
    cursor = stop;
  }
  return result+source.slice(cursor);
}

// The names that a file asks for with require(), or null when only the parser
// can tell. Everything else that the file asks for is an import.
const mention = /\brequire\b(?:\s*\(\s*(?:'([^'\\\r\n]*)'|"([^"\\\r\n]*)")\s*,?\s*\)|\s*[(.?[<]|\s*\/[/*])?/g;
const typeImport = /^(?:import|export)\s+type(?:of)?\s+(?!from\b|,)[\w$\s,*{}]*\bfrom\s*$|^import\s*\{(?:\s*type(?:of)?\s+(?!as\b)[\w$]+(?:\s+as\s+[\w$]+)?\s*(?:,|(?=\})))+\s*\}\s*from\s*$/;

// An escaped letter can hide any of this.
const hidden = /\\(?:x[2-7]|u(?:00|\{0*)[2-7][\da-f])|\bimport\s*\(/i;

function required(source) {
  if (hidden.test(source)) return null;
  const names = new Map();
  for (const {index,0:text,1:single,2:double} of source.matchAll(mention)) {
    const name = single ?? double;
    if (name!==undefined) names.set(name,(names.get(name) ?? 0)+1);
    else if (text!=='require' && !commented(source,index)) return null;
  }
  // The same name anywhere else may be an import, apart from one of types.
  for (const [name,count] of names) {
    let others = -count;
    for (const quoted of ["'"+name+"'",'"'+name+'"']) {
      for (let at = source.indexOf(quoted); at>=0; at = source.indexOf(quoted,at+1)) {
        const start = Math.max(source.lastIndexOf('\nimport',at),source.lastIndexOf('\nexport',at))+1;
        if (!typeImport.test(source.slice(start,at))) others++;
      }
    }
    if (others) return null;
  }
  return names;
}

// The names in the require() calls of compiled code, which has one statement on
// a line, or null when only the parser can tell. A wrong name would be a module
// that nobody asked for, so nothing before it on the line may be unclear.
const call = /\brequire\b(?:\((?:"([^"\\\r\n]*)"|'([^'\\\r\n]*)')\))?/g;
const closed = /"[^"\\]*"|'[^'\\]*'|\/\*.*?\*\//g;
const LINE = 1000;

function called(code) {
  // The start of a comment that looks like all of it, and an escaped letter.
  if (/\/\*\/|\\u(?:00|\{0*)[67]/.test(code)) return null;
  const names = new Set();
  const tick = code.indexOf('`');
  let last = 0;
  for (const {index,1:double,2:single} of code.matchAll(call)) {
    const name = double ?? single;
    const start = code.lastIndexOf('\n',index-1)+1;
    const between = code.slice(last,index);
    last = index;
    if (tick>=0 && tick<index || between.lastIndexOf('/*')>between.lastIndexOf('*/') ||
        index-start>LINE || /\\\r?\n$/.test(code.slice(Math.max(0,start-3),start))) return null;
    const before = code.slice(start,index);
    if (/^\s*\/\/.*$/.test(before)) continue;
    if (name===undefined || /["'/]/.test(before.replace(closed,'')) || /(?:[.$\u0080-\uffff]|\bnew)\s*$/.test(before)) return null;
    names.add(name);
  }
  return names;
}
module.exports = {inside,commented,eraseTypeImports,eraseComponentTypes,required,called};
