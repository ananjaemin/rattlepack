'use strict';
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');

// Commands for react-native.config.js. They replace the ones that run Metro and
// take the same flags. The CLI rejects a flag that is not listed here, so a
// setting Rattlepack cannot follow stops the build instead of being ignored.
const list = value => value.split(',');
const several = (value,previous=[]) => [...previous,value];

function launch(command,args,stdio) {
  // Xcode starts Node by its full path, often without node in PATH.
  const env = {...process.env,PATH:path.dirname(process.execPath)+path.delimiter+process.env.PATH};
  return spawn(path.join(__dirname,'rattlepack'),[command,...args],{stdio,env});
}

// The CLI loads this file long before it runs the command. The process of the
// command starts right away and waits for its arguments, see bundle/ahead.cjs.
function begin([command,...args]) {
  if (command!=='bundle' && command!=='start' || args.includes('--help') || args.includes('-h')) return;
  const [,count='4'] = /--max-workers[= ](\d+)/.exec(args.join(' ')) ?? [];
  const child = launch(command,['--ahead',count],['inherit','inherit','inherit','ipc']);
  child.on('error',()=>{});
  // The CLI can also end without running the command.
  child.unref();
  child.channel?.unref();
  return {command,child,around:surroundings()};
}
const surroundings = ()=>JSON.stringify([process.cwd(),process.env]);
let early = begin(process.argv.slice(2));

function take(command,args) {
  const {child,around,...started} = early ?? {};
  early = undefined;
  if (started.command===command && child.connected && around===surroundings()) {
    child.ref();
    child.send(args,()=>{});
    return child;
  }
  child?.kill();
  return launch(command,args,'inherit');
}

async function run(command,args) {
  const child = take(command,args);
  // The terminal sends Ctrl+C to the child too. Stay until it has stopped.
  const interrupt = () => {};
  const terminate = () => child.kill();
  process.on('SIGINT',interrupt);
  process.on('SIGTERM',terminate);
  try {
    const [code,signal] = await once(child,'exit');
    if (code) throw Error('rattlepack '+command+' failed with exit code '+code);
    if (signal && signal!=='SIGINT' && signal!=='SIGTERM')
      throw Error('rattlepack '+command+' was stopped by '+signal);
  } finally {
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',terminate);
  }
}

const compiler = [
  {name:'--babel',description:'Run the Babel config of the project'},
  {name:'--worklets',description:'Build for Worklets in bundle mode, includes --babel'},
  {name:'--polyfill <module>',description:'Module to run before the entry, repeatable',parse:several},
];
function compilerFlags(args) {
  return [...['babel','worklets'].filter(name=>args[name]).map(name=>'--'+name),
    ...(args.polyfill ?? []).flatMap(name=>['--polyfill',name])];
}

const bundle = {
  name:'bundle',
  description:'Build a JavaScript bundle with Rattlepack.',
  options:[
    {name:'--entry-file <path>',description:'Entry file, absolute or relative to the project root'},
    {name:'--platform <string>',description:'Either "ios" or "android"',default:'ios'},
    {name:'--dev [boolean]',description:'Build a development bundle',
      parse:value=>value!=='false',default:true},
    {name:'--minify [boolean]',description:'Defaults to the opposite of --dev',
      parse:value=>value!=='false'},
    {name:'--bundle-output <string>',description:'File to write the bundle to'},
    {name:'--sourcemap-output <string>',description:'File to write the source map to'},
    {name:'--assets-dest <string>',description:'Directory to copy assets to'},
    {name:'--asset-catalog-dest <string>',description:'Directory with the iOS asset catalog to fill'},
    {name:'--max-workers <number>',description:'Number of workers, 4 by default'},
    {name:'--reset-cache',description:'Ignore cached transforms'},
    ...compiler,
    // Xcode passes these to React Native's own script, which has no other way
    // to find the config. It is already loaded here.
    {name:'--config-cmd <string>',description:'Accepted for Xcode, not used'},
    {name:'--load-config <string>',description:'Accepted for Xcode, not used'},
  ],
  func(_argv,{root},args) {
    if (!args.entryFile || !args.bundleOutput) throw Error('Expected --entry-file and --bundle-output');
    const {dev=true,minify=!dev} = args;
    const flags = [args.entryFile,'--root',root,'--platform',args.platform ?? 'ios','--out',args.bundleOutput];
    if (dev) flags.push('--dev');
    if (minify===dev) flags.push(minify ? '--minify' : '--no-minify');
    if (args.sourcemapOutput) flags.push('--map',args.sourcemapOutput);
    if (args.assetsDest) flags.push('--assets',args.assetsDest);
    if (args.assetCatalogDest) flags.push('--asset-catalog',args.assetCatalogDest);
    if (args.maxWorkers) flags.push('--workers',args.maxWorkers);
    if (args.resetCache) flags.push('--reset-cache');
    return run('bundle',[...flags,...compilerFlags(args)]);
  },
};

const start = {
  name:'start',
  description:'Start the Rattlepack development server.',
  options:[
    {name:'--port <number>',description:'Defaults to RCT_METRO_PORT, then 8081'},
    {name:'--projectRoot <path>',description:'Directory of the app'},
    {name:'--watchFolders <list>',description:'More directories to watch, separated by commas',parse:list},
    {name:'--max-workers <number>',description:'Number of workers, 4 by default'},
    {name:'--reset-cache, --resetCache',description:'Ignore cached transforms'},
    ...compiler,
    {name:'--lan',description:'Let devices on the network connect'},
    {name:'--no-interactive',description:'Turn off the key commands'},
  ],
  func(_argv,{root},args) {
    const flags = ['--root',args.projectRoot ?? root,
      '--port',args.port ?? (process.env.RCT_METRO_PORT || '8081')];
    for (const folder of args.watchFolders ?? []) flags.push('--watch-folder',folder);
    if (args.maxWorkers) flags.push('--workers',args.maxWorkers);
    if (args.resetCache) flags.push('--reset-cache');
    if (args.lan) flags.push('--lan');
    if (args.interactive===false) flags.push('--no-interactive');
    return run('start',[...flags,...compilerFlags(args)]);
  },
};

module.exports = [bundle,start];
