'use strict';
const path = require('node:path');
const fs = require('node:fs');
const {createHash} = require('node:crypto');

function assetData(file,root,platform) {
  const dir = path.dirname(file);
  const ext = path.extname(file);
  const type = ext.slice(1);
  const name = path.basename(file,ext).replace(/\.(ios|android|native)$/,'').replace(/@[\d.]+x$/,'');
  const variants = new Map();
  for (const candidate of fs.readdirSync(dir)) {
    if (!candidate.startsWith(name) || !candidate.endsWith(ext)) continue;
    const part = candidate.slice(name.length,-ext.length);
    const match = /^(?:@(\d+(?:\.\d+)?)x)?(?:\.(ios|android|native))?$/.exec(part);
    if (!match || (match[2] && match[2] !== platform && match[2] !== 'native')) continue;
    const rank = match[2] === platform ? 2 : match[2] ? 1 : 0;
    const scale = Number(match[1] ?? 1);
    if (scale>0 && (variants.get(scale)?.rank ?? -1)<rank)
      variants.set(scale,{rank,file:path.join(dir,candidate)});
  }
  if (!variants.size) throw Error('Missing asset '+file);
  const scales = [...variants.keys()].sort((a,b)=>a-b);
  const files = scales.map(scale=>variants.get(scale).file);
  const hash = createHash('sha256');
  let width,height;
  for (const [i,target] of files.entries()) {
    const bytes = fs.readFileSync(target);
    hash.update(bytes);
    if (!i && /^(png|jpg|jpeg|webp|bmp|gif|avif|heic|svg)$/i.test(type)) {
      const size = require('image-size').imageSize(bytes);
      width = size.width/scales[0];
      height = size.height/scales[0];
    }
  }
  const relative = path.relative(root,dir).split(path.sep).map(part=>part==='..'?'_up':part).join('/');
  return {__packager_asset:true,name,type,width,height,files,scales,hash:hash.digest('hex'),
    fileSystemLocation:dir,httpServerLocation:path.posix.join('/assets',relative)};
}

const density = new Map([[0.75,'ldpi'],[1,'mdpi'],[1.5,'hdpi'],[2,'xhdpi'],[3,'xxhdpi'],[4,'xxxhdpi']]);
function copyAssets(assets,platform,dest) {
  const seen = new Set();
  const keep = new Set();
  for (const asset of assets) {
    const {name,type,httpServerLocation,files,scales} = asset;
    const base = httpServerLocation.slice(1);
    for (const [i,file] of files.entries()) {
      const scale = scales[i];
      let target;
      if (platform==='ios') {
        target = path.join(dest,base,name+(scale===1?'':'@'+scale+'x')+'.'+type);
      } else {
        const image = /^(png|jpe?g|gif|webp|bmp|xml|avif)$/i.test(type);
        if (image && !density.has(scale)) throw Error('Unsupported Android density '+scale);
        const folder = image ? 'drawable-'+density.get(scale) : 'raw';
        const id = (base+'/'+name).toLowerCase().replace(/\//g,'_').replace(/[^a-z0-9_]/g,'').replace(/^assets_/,'');
        target = path.join(dest,folder,id+'.'+type);
        keep.add('@'+(image?'drawable':'raw')+'/'+id);
      }
      if (seen.has(target)) throw Error('Asset collision '+target);
      seen.add(target);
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
module.exports = {assetData,copyAssets};
