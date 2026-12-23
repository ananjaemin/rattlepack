'use strict';
const {decode,encode} = require('@jridgewell/sourcemap-codec');

function table() {
  const values = [], ids = new Map();
  return {values,add(value) {
    if (!ids.has(value)) ids.set(value,values.push(value)-1);
    return ids.get(value);
  }};
}

// Hermes maps offsets in the bytecode to the bundle, and the bundle's own map has
// a section per module. The result leads from the bytecode to the sources, as
// React Native's compose-source-maps.js does with Metro.
function compose(bundle,bytecode) {
  const map = JSON.parse(bundle), compiled = JSON.parse(bytecode);
  // Metro writes one map for the whole bundle.
  const sections = map.sections ?? [{offset:{line:0,column:0},map}];
  const sources = table(), names = table(), sourcesContent = [], decoded = new Map();

  function rows(section) {
    if (!decoded.has(section)) decoded.set(section,decode(section.map.mappings));
    return decoded.get(section);
  }
  // The last item that starts at or before a position.
  function before(items,start,position) {
    let low = 0, high = items.length;
    while (low < high) {
      const middle = (low+high) >>> 1;
      if (start(items[middle]) <= position) low = middle+1;
      else high = middle;
    }
    return items[low-1];
  }
  function origin(line,column) {
    const section = before(sections,({offset})=>offset.line,line);
    const row = section && rows(section)[line-section.offset.line];
    const segment = row && before(row,([start])=>start,column);
    if (!segment || segment.length<4) return [];
    const {map} = section, [,source,sourceLine,sourceColumn,name] = segment;
    const id = sources.add(map.sources[source]);
    sourcesContent[id] ??= map.sourcesContent?.[source] ?? null;
    return [id,sourceLine,sourceColumn,...(name===undefined ? [] : [names.add(map.names[name])])];
  }

  // Hermes can write several segments for one offset, of which the last counts.
  const mappings = encode(decode(compiled.mappings).map(row=>
    row.filter(([offset],i)=>offset!==row[i+1]?.[0])
      .map(([offset,,line,column])=>line===undefined ? [offset] : [offset,...origin(line,column)])));
  return JSON.stringify({...compiled,sources:sources.values,names:names.values,sourcesContent,mappings});
}

module.exports = {compose};
