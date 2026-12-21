'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {execute} = require('../scripts/check-registration.cjs');

function checkLocales(root,platform,code) {
  const ctx = execute(code,platform);
  const {LANGUAGES} = ctx.__r(0);
  assert.equal(LANGUAGES.length,25);
  const dir = path.join(root,'app/i18n/locales');
  const source = fs.readFileSync(path.join(dir,'../index.ts'),'utf8');
  const filenames = [...source.matchAll(/require\('\.\/locales\/([\w-]+\.json)'\)/g)];
  assert.equal(filenames.length,LANGUAGES.length);
  for (const [index,{value,file}] of LANGUAGES.entries()) {
    const expected = JSON.parse(fs.readFileSync(path.join(dir,filenames[index][1]),'utf8'));
    assert.deepEqual(JSON.parse(JSON.stringify(file())),expected,value);
  }
}
module.exports = {checkLocales};
