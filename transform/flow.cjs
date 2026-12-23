'use strict';

// Flow's own parser returns Babel's AST, with component syntax, enums and match
// already lowered as React Native expects. It does not know `#name in object`,
// so Babel gets a second look before the error counts.
function parseFlow(source,filename,options) {
  try {
    return require('flow-parser').parse(source,{sourceFilename:filename,flow:'all',babel:true,...options});
  } catch (error) {
    try {
      return require('@babel/parser').parse(source,{sourceFilename:filename,sourceType:'unambiguous',
        plugins:[['flow',{all:true}],'jsx'],...options});
    } catch { throw error; }
  }
}
module.exports = {parseFlow};
