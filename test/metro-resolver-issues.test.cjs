'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const {createRequire} = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const binary = process.env.RATTLEPACK_TEST_BINARY || path.resolve(__dirname,'../.darwin/rattlepack');

// https://github.com/react/metro/issues/2166
// The invalid cases intentionally have no legacy file fallback.
for (const [name,sub,exports,filename,error] of [
  ['empty wildcard','lib',{'./lib*':'./dist/lib*.js'},'dist/lib.js','ERR_PACKAGE_PATH_NOT_EXPORTED'],
  ['nonempty wildcard','libX',{'./lib*':'./dist/lib*.js'},'dist/libX.js'],
  ['empty wildcard with suffix','lib.js',{'./lib*.js':'./dist/lib*.js'},'dist/lib.js','ERR_PACKAGE_PATH_NOT_EXPORTED'],
  ['case-insensitive reserved segment','a',{'./a':'./NODE_MODULES/a.js'},'NODE_MODULES/a.js','ERR_INVALID_PACKAGE_TARGET'],
  ['case-insensitive wildcard segment','sub/Node_Modules/a',{'./sub/*':'./dist/*.js'},'dist/Node_Modules/a.js','ERR_INVALID_MODULE_SPECIFIER'],
  ['numeric condition','a',{'./a':{'0':'./x.js',default:'./y.js'}},'y.js','ERR_INVALID_PACKAGE_CONFIG'],
  ['non-index condition','a',{'./a':{'01':'./x.js',default:'./y.js'}},'y.js'],
  ['non-index upper bound','a',{'./a':{'4294967295':'./x.js',default:'./y.js'}},'y.js'],
]) {
  test('Metro #2166 exports: '+name,t=>{
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'rp-exports-')));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const origin = path.join(root,'app.js');
    const dir = path.join(root,'node_modules/pkg');
    const target = path.join(dir,filename);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(origin,'');
    fs.writeFileSync(target,'');
    fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({exports}));
    const request = 'pkg/'+sub;
    const resolve = ()=>createRequire(origin).resolve(request);
    if (error) assert.throws(resolve,{code:error});
    else assert.equal(resolve(),target);
    const result = spawnSync(binary,['resolve',request,'--from',origin,'--platform','ios'],{encoding:'utf8'});
    assert.equal(result.status,error?1:0,result.stderr);
    assert.equal(result.stdout.trimEnd(),error?'':target);
  });
}
