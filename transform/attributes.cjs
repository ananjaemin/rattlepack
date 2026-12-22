'use strict';

// Only a JSX attribute can hold a string that runs past the end of its line.
// Parsing is slow, so leave out strings that end in an equals sign and files
// without a closing tag.
const broken = /[\w$-]\s*=\s*(?:"[^"\r\n]*\r?\n|'[^'\r\n]*\r?\n)/;
const closed = /\/\s*>|<\s*\//;

function parse(source,filename) {
  if (/\.tsx?$/.test(filename)) return require('oxc-parser').parseSync(filename,source).program;
  return require('hermes-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true}).program;
}

// Babel joins the lines of an attribute with one space. SWC keeps the line
// breaks. Space after the attribute keeps later code in place for source maps.
function joinAttributes(source,filename) {
  if (!broken.test(source) || !closed.test(source)) return source;
  const edits = [];
  let program;
  // The compiler reports syntax errors with their place in the file.
  try { program = parse(source,filename); } catch { return source; }
  const visit = node=>{
    if (!node || typeof node!=='object') return;
    if (Array.isArray(node)) return node.forEach(visit);
    const {value} = node;
    if (node.type==='JSXAttribute' && typeof value?.value==='string') {
      const raw = source.slice(value.start,value.end);
      const joined = raw.replace(/\n\s+/g,' ');
      const lost = raw.split('\n').length-joined.split('\n').length;
      if (lost) edits.push([value,joined+'\n'.repeat(lost)+' '.repeat(raw.length-raw.lastIndexOf('\n')-1)]);
    }
    for (const key in node) if (key!=='loc') visit(node[key]);
  };
  visit(program);
  for (const [{start,end},text] of edits.sort(([a],[b])=>b.start-a.start)) {
    source = source.slice(0,start)+text+source.slice(end);
  }
  return source;
}
module.exports = {joinAttributes};
