'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {pipeline} = require('node:stream/promises');

const types = new Map(Object.entries({
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif',
  webp:'image/webp', avif:'image/avif', bmp:'image/bmp', heic:'image/heic',
  ttf:'font/ttf', otf:'font/otf', woff:'font/woff', woff2:'font/woff2',
  mp3:'audio/mpeg', wav:'audio/wav', mp4:'video/mp4', m4a:'audio/mp4',
}));

// Requests select a record from the active bundle. Never append request
// segments to a filesystem path. Each density has its own exact URL.
function indexAssets(assets = []) {
  const index = new Map();
  for (const asset of assets) {
    const base = asset.httpServerLocation.replace(/\/$/,'');
    if (base !== '/assets' && !base.startsWith('/assets/')) continue;
    for (const [i,file] of asset.files.entries()) {
      const scale = asset.scales[i];
      const suffix = scale === 1 ? '' : '@'+scale+'x';
      const url = base+'/'+asset.name+suffix+'.'+asset.type;
      index.set(url,{file:fs.realpathSync(file),hash:asset.hash,
        type:types.get(asset.type) ?? 'application/octet-stream'});
    }
  }
  return index;
}

async function serveAsset(record,hash,res) {
  const missing = () => res.writeHead(404).end('Unknown asset');
  if (!record || hash !== record.hash) return missing();
  let file;
  try {
    if (await fs.promises.realpath(record.file) !== record.file) return missing();
    file = await fs.promises.open(record.file,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const stat = await file.stat();
    if (!stat.isFile() || path.extname(record.file) === '') return missing();
    res.writeHead(200,{'Content-Type':record.type,'Content-Length':stat.size});
    await pipeline(file.createReadStream({autoClose:false}),res);
  } catch {
    if (!res.headersSent) return missing();
    res.destroy();
  } finally { await file?.close(); }
}

module.exports = {indexAssets,serveAsset};
