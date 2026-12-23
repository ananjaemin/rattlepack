'use strict';
const {parseArgs} = require('node:util');
const fs = require('node:fs');
const os = require('node:os');
const {start} = require('./server.cjs');
const {listenForKeys} = require('./keys.cjs');
const {ignoredConfig,warn} = require('../bundle/warnings.cjs');
const {readConfig} = require('../bundle/config.cjs');
const {ahead} = require('../bundle/ahead.cjs');
const {usesExpo} = require('../standalone/expo.cjs');
async function main() {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{
    root:{type:'string',default:'.'},port:{type:'string',default:'8081'},
    workers:{type:'string',default:'4'},'watch-folder':{type:'string',multiple:true},
    'reset-cache':{type:'boolean'},babel:{type:'boolean'},worklets:{type:'boolean'},
    polyfill:{type:'string',multiple:true},'no-interactive':{type:'boolean'},lan:{type:'boolean'},
  }});
  const [entry] = positionals;
  if (positionals.length > 1 || entry !== undefined && !/^[\w-][\w.-]*\.[jt]sx?$/.test(entry))
    throw Error('Expected a single entry filename in the app root');
  const root = fs.realpathSync(values.root);
  const {alias,sourceExts,inlineRem,expo=usesExpo(root),...config} = readConfig(root);
  const watchFolders = [...config.watchFolders,...(values['watch-folder'] ?? []).map(file=>fs.realpathSync(file))];
  process.chdir(root);
  warn(ignoredConfig(root,{babel:values.babel || values.worklets || expo}));
  const server = await start({entry,root,watchFolders,port:Number(values.port),lan:values.lan,workers:Number(values.workers),
    resetCache:values['reset-cache'],babel:values.babel,worklets:values.worklets,alias,sourceExts,inlineRem,expo,
    polyfills:[...config.polyfills,...(values.polyfill ?? [])]});
  console.log('Rattlepack HMR http://127.0.0.1:' + server.port + '/' + server.entry + '.bundle?platform=ios');
  if (values.lan) {
    // Wi-Fi and Ethernet. The other interfaces belong to VPNs and virtual machines.
    const addresses = Object.entries(os.networkInterfaces()).filter(([name])=>/^en\d/.test(name)).flatMap(([,list])=>list)
      .filter(({family,address})=>family==='IPv4' && !address.startsWith('169.254.')).map(({address})=>address+':'+server.port);
    console.log('Any device on your network can load this app'+(addresses.length ? ' from '+addresses.join(' or ') : ''));
  }
  let keys;
  const stop = () => {
    keys?.close();
    server.close().catch(console.error);
  };
  if (!values['no-interactive']) keys = listenForKeys({port:server.port,send:server.send,stop});
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
}
ahead(()=>main().catch(error => {
  console.error(error.code==='EADDRINUSE' ? 'Port '+error.port+' is in use. Stop the other server or pass --port' : error);
  process.exitCode=1;
}));
