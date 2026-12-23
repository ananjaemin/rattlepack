'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {createHash} = require('node:crypto');

function parts(file) {
  const ext = path.extname(file);
  return {dir:path.dirname(file),ext,
    name:path.basename(file,ext).replace(/\.(ios|android|native)$/,'').replace(/@[\d.]+x$/,'')};
}

// One name for every density and platform variant of an image.
function variant(file) {
  const {dir,ext,name} = parts(file);
  return path.join(dir,name+ext);
}

function densities(file,platform) {
  const {dir,ext,name} = parts(file);
  const variants = new Map();
  for (const candidate of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!candidate.startsWith(name) || !candidate.endsWith(ext)) continue;
    const part = candidate.slice(name.length,-ext.length);
    const match = /^(?:@(\d+(?:\.\d+)?)x)?(?:\.(ios|android|native))?$/.exec(part);
    if (!match || (match[2] && match[2] !== platform && match[2] !== 'native')) continue;
    const rank = match[2] === platform ? 2 : match[2] ? 1 : 0;
    const scale = Number(match[1] ?? 1);
    if (scale>0 && (variants.get(scale)?.rank ?? -1)<rank)
      variants.set(scale,{rank,file:path.join(dir,candidate)});
  }
  return variants;
}

function assetData(file,root,platform,expo) {
  const {dir,ext,name} = parts(file);
  const type = ext.slice(1);
  const variants = densities(file,platform);
  if (!variants.size) throw Error('Missing asset '+file);
  const scales = [...variants.keys()].sort((a,b)=>a-b);
  const files = scales.map(scale=>variants.get(scale).file);
  const hash = createHash('md5');
  const fileHashes = [];
  let width,height;
  for (const [i,target] of files.entries()) {
    const bytes = fs.readFileSync(target);
    hash.update(bytes);
    fileHashes.push(createHash('md5').update(bytes).digest('hex'));
    if (!i && /^(png|jpg|jpeg|webp|bmp|gif|avif|heic|svg)$/i.test(type)) {
      const size = require('image-size').imageSize(bytes);
      width = size.width/scales[0];
      height = size.height/scales[0];
    }
  }
  const relative = path.relative(root,dir).split(path.sep).map(part=>part==='..'?'_up':part).join('/');
  return {__packager_asset:true,name,type,width,height,files,scales,hash:hash.digest('hex'),
    // The name of each file in an update.
    ...(expo && {fileHashes}),fileSystemLocation:dir,httpServerLocation:path.posix.join('/assets',relative)};
}

// The app computes the same folders from @react-native/asset-utils.
const density = new Map([[0.75,'ldpi'],[1,'mdpi'],[1.5,'hdpi'],[2,'xhdpi'],[3,'xxhdpi'],[4,'xxxhdpi']]);
const drawable = new Set(['gif','heic','heif','jpeg','jpg','ktx','png','webp','xml']);
// iPhones only look for these. An image that has none of them keeps one file.
function copiedScales(platform,scales) {
  if (platform!=='ios') return scales;
  const common = scales.filter(scale=>[1,2,3].includes(scale));
  return common.length ? common : [scales.find(scale=>scale>3) ?? scales.at(-1)];
}
function copyAssets(assets,platform,dest) {
  const seen = new Map();
  const keep = new Set();
  for (const asset of assets) {
    const {name,type,httpServerLocation,files,scales} = asset;
    const base = httpServerLocation.slice(1);
    const copied = copiedScales(platform,scales);
    for (const [i,file] of files.entries()) {
      const scale = scales[i];
      if (!copied.includes(scale)) continue;
      let target;
      if (platform==='ios') {
        target = path.join(dest,base,name+(scale===1?'':'@'+scale+'x')+'.'+type);
      } else {
        const image = drawable.has(type);
        const folder = image ? 'drawable-'+(density.get(scale) ?? Math.round(scale*160)+'dpi') : 'raw';
        const id = (base+'/'+name).toLowerCase().replace(/\//g,'_').replace(/[^a-z0-9_]/g,'').replace(/^assets_/,'');
        target = path.join(dest,folder,id+'.'+type);
        keep.add('@'+(image?'drawable':'raw')+'/'+id);
      }
      // Raw resources have no densities, so the largest scale stays.
      if ((seen.get(target) ?? asset)!==asset) throw Error('Asset collision '+target);
      seen.set(target,asset);
      fs.mkdirSync(path.dirname(target),{recursive:true});
      fs.copyFileSync(file,target);
    }
  }
  // Only JavaScript names these files, so resource shrinking would drop them.
  if (keep.size) {
    fs.mkdirSync(path.join(dest,'raw'),{recursive:true});
    fs.writeFileSync(path.join(dest,'raw/keep.xml'),
      '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="'+[...keep].join(',')+'" />\n');
  }
}
module.exports = {assetData,copyAssets,densities,variant};
