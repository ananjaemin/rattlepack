'use strict';
const {test} = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const {assetData,copyAssets} = require('../standalone/assets.cjs');

test('asset families resolve missing base density, platform and output names',t=>{
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rp-density-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const images = path.join(root,'Images');
  fs.mkdirSync(images);
  const file = path.join(images,'Icon.png');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQmQAAAAASUVORK5CYII=','base64');
  for (const suffix of ['@2x','@2x.ios','@3x.android']) fs.writeFileSync(path.join(images,'Icon'+suffix+'.png'),png);
  const ios = assetData(file,root,'ios');
  const android = assetData(file,root,'android');
  assert.deepEqual(ios.scales,[2]);
  assert.equal(ios.width,0.5);
  assert.equal(path.basename(ios.files[0]),'Icon@2x.ios.png');
  assert.deepEqual(android.scales,[2,3]);
  assert.equal(android.httpServerLocation,'/assets/Images');
  copyAssets([ios],'ios',path.join(root,'ios'));
  copyAssets([android],'android',path.join(root,'android'));
  for (const file of ['ios/assets/Images/Icon@2x.png','android/drawable-xhdpi/images_icon.png',
    'android/drawable-xxhdpi/images_icon.png']) assert.deepEqual(fs.readFileSync(path.join(root,file)),png);
  assert.match(fs.readFileSync(path.join(root,'android/raw/keep.xml'),'utf8'),/tools:keep="@drawable\/images_icon"/);
  assert.equal(fs.existsSync(path.join(root,'ios/raw')),false);
});
