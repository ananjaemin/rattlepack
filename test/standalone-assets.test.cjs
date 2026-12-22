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

test('files are copied where React Native looks for them',t=>{
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'rp-folders-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const copied = (platform,type,scales)=>{
    const files = scales.map(scale=>path.join(root,'a@'+scale+'x.'+type));
    for (const [i,file] of files.entries()) fs.writeFileSync(file,String(scales[i]));
    const out = path.join(root,platform+type);
    copyAssets([{name:'a',type,httpServerLocation:'/assets',files,scales}],platform,out);
    return fs.readdirSync(out,{recursive:true}).filter(name=>name.includes('.') && !name.endsWith('keep.xml')).sort();
  };
  assert.deepEqual(copied('android','heic',[1,2.5]),['drawable-400dpi/a.heic','drawable-mdpi/a.heic']);
  assert.deepEqual(copied('android','avif',[1,3]),['raw/a.avif']);
  assert.equal(fs.readFileSync(path.join(root,'androidavif/raw/a.avif'),'utf8'),'3');
  assert.deepEqual(copied('android','mp4',[1]),['raw/a.mp4']);
  assert.deepEqual(copied('ios','png',[1,1.5,3,4]),['assets/a.png','assets/a@3x.png']);
  assert.deepEqual(copied('ios','gif',[0.75,1.5,4,5]),['assets/a@4x.gif']);
  assert.deepEqual(copied('ios','webp',[0.75,1.5]),['assets/a@1.5x.webp']);
});
