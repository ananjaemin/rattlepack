'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {createRequire} = require('node:module');
const {execFileSync} = require('node:child_process');

// Always use the application's compiler. A different Hermes version can
// produce bytecode that its native runtime refuses to load.
function bytecode(root,code,compact=false) {
  const app = createRequire(path.join(root,'package.json'));
  const compiler = path.join(path.dirname(app.resolve('hermes-compiler/package.json')),
    'hermesc','osx-bin','hermesc');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'rp-hermes-'));
  try {
    const input = path.join(dir,'app.js');
    const output = path.join(dir,'app.hbc');
    fs.writeFileSync(input,code);
    const args = ['-w','-O','-emit-binary','-out',output];
    if (compact) args.push('-g0');
    execFileSync(compiler,[...args,input],{stdio:['ignore','ignore','pipe']});
    const data = fs.readFileSync(output);
    if (data.length<8 || data.readBigUInt64LE()!==0x1f1903c103bc1fc6n)
      throw Error('Invalid Hermes bytecode header');
    return data;
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
module.exports = {bytecode};
