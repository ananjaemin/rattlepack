// Builds the same entries with Metro and with the default engine, then compares
// the files each request resolves to and what the bundles do on Hermes. Every
// difference that is not listed below fails the run.
const fs = require('node:fs'), path = require('node:path');
const {spawnSync} = require('node:child_process');
const {bundle} = require('../../bundle/index.cjs');
const table = require('./table.cjs');

const [appArg,host,out,only] = process.argv.slice(2);
const app = fs.realpathSync(appArg);
fs.mkdirSync(out,{recursive:true});
// The default engine runs every import where it stands, so Metro must too.
fs.writeFileSync(path.join(app,'metro.config.js'),`const {getDefaultConfig,mergeConfig} = require('@react-native/metro-config');
module.exports = mergeConfig(getDefaultConfig(__dirname),{
  // Metro keeps results of an older Babel configuration otherwise.
  cacheVersion:'${process.pid}',
  transformer:{getTransformOptions:async()=>({transform:{inlineRequires:false}})},
});
`);
// React Native's preset deletes Flow enums before its own plugin sees them, and
// it has none for export * as, which Zod 4 uses.
fs.writeFileSync(path.join(app,'babel.config.js'),`module.exports = {
  presets:['module:@react-native/babel-preset'],
  plugins:['babel-plugin-transform-flow-enums'${only ? ",'@babel/plugin-transform-export-namespace-from','react-native-worklets/plugin'" : ''}],
};
`);
process.chdir(app);

// Screens with worklets of their own or of a package need Babel in both.
const worklets = /^(reanimated|bottom-sheet|gesture-handler|keyboard-controller)$/;
const entries = only ? fs.readdirSync('libraries').filter(file=>file.endsWith('.js')).map(file=>path.basename(file,'.js'))
  .filter(name=>only==='all' || only.split(',').includes(name))
  .map(name=>({name,entry:'libraries/'+name+'.js',run:'__compare()',babel:worklets.test(name)})) : [
  {name:'template',entry:'index.js',run:'__compare()'},
  {name:'language',entry:'language/index.js',run:'__language()'},
  {name:'rntester',entry:'tester/compare.js',run:'__compare()'},
].filter(({entry})=>fs.existsSync(path.join(app,entry)));
const modes = [{name:'dev',dev:true},{name:'release'},{name:'minified',minify:true}];

const minor = Number(require(path.join(app,'node_modules/react-native/package.json')).version.split('.')[1]);

// Differences that are intended or do not reach the app, with the modes they
// appear in.
const known = [
  // The development server has a hot update client of its own.
  {files:/ (node_modules\/react-native\/Libraries\/Utilities\/HMRClient\.js|node_modules\/metro-runtime\/src\/modules\/(HMRClient|vendor\/eventemitter3)\.js)$/,modes:['dev']},
  {lines:/^RedBox$/,modes:['dev']},
  // Metro runs polyfills outside its graph.
  {files:/^only Rattlepack includes node_modules\/@react-native\/js-polyfills\//},
  // import() is a promise around require() here.
  {files:/^only Metro .*metro(:|-)runtime\/(src\/)?modules\/asyncRequire/},
  // Development JSX goes through jsxDEV, which also names the source line.
  {files:/jsx-(dev-)?runtime/,modes:['dev']},
  // Imports that nothing uses once JSX and Codegen have run.
  {files:/^only Metro resolves react in .*\.tsx$/},
  {files:/^only Metro resolves react-native\/Libraries\/Utilities\/codegenNative(Component|Commands) in /},
  // A function that only development reaches, with nothing left that calls it.
  {files:/^only Metro resolves react-native\/Libraries\/Utilities\/HMRClient in node_modules\/react-native-worklets\//,modes:['release','minified']},
  // Warnings that only Metro and its Babel preset print.
  {lines:/^log \d (Deep imports from the 'react-native' package are deprecated|Require cycle:)/,modes:['dev']},
  // SWC replaces process.env.NODE_ENV even where process is a parameter.
  {lines:/^shadowed process: /},
  // Babel leaks functions out of blocks in development only.
  {lines:/^functions in blocks: /,modes:['dev']},
  // Before 0.89 React Native's preset compiles destructuring, and Babel then reads
  // computed keys first when there is a rest property.
  {lines:/^order of computed keys: /,before:89},
  // Minified code has other names, and SWC may read a constant before its line ran.
  {lines:/^(names|default class name|(var|const) read early): /,modes:['minified']},
];
const isKnown = (kind,text,mode)=>known.some(rule=>rule[kind]?.test(text) && (!rule.modes || rule.modes.includes(mode)) &&
  (!rule.before || minor<rule.before));

// Each compiler brings helpers of its own.
const helper = file=>/(^|\/)@(swc\/helpers|babel\/runtime)\/|^metro:babel-runtime\//.test(file);
// Metro names an image without a plain file after one of its scales.
const relative = file=>path.relative(app,file).replace(/^.*(?=@swc\/helpers\/)/,'').replace(/@[\d.]+x(?=\.png$)/,'');
// An optional package that is not installed.
const missing = file=>file.startsWith('\0');
function graphOf(graph) {
  const files = new Map();
  for (const [file,module] of graph.dependencies) {
    const edges = new Map();
    for (const dependency of module.dependencies.values()) {
      const request = dependency.data?.name ?? dependency.request;
      const target = dependency.absolutePath ?? dependency.path;
      edges.set(request,(edges.get(request) ?? new Set()).add(target && !missing(target) ? relative(target) : 'nothing'));
    }
    if (!missing(file)) files.set(relative(file),edges);
  }
  return files;
}
const list = set=>[...set].sort().join(' and ');

function compareGraphs(metro,native,mode) {
  const problems = [];
  let same = 0;
  // Where nothing in Metro imports a file, no request below stands for it.
  const imported = new Set([...metro.values()].flatMap(edges=>[...edges.values()].flatMap(targets=>[...targets])));
  for (const [file,edges] of metro) {
    const other = native.get(file);
    if (!other) { if (!helper(file) && !imported.has(file)) problems.push('only Metro includes '+file); continue; }
    for (const [request,targets] of edges) {
      const found = other.get(request);
      if (!found) { if (!helper(request)) problems.push(`only Metro resolves ${request} in ${file}`); }
      else if (list(targets)!==list(found)) problems.push(`${request} in ${file} is ${list(targets)} in Metro and ${list(found)} here`);
      else same++;
    }
  }
  for (const file of native.keys()) if (!metro.has(file) && !helper(file)) problems.push('only Rattlepack includes '+file);
  return {same,problems:problems.filter(line=>!isKnown('files',line,mode))};
}

function run(bundleFile,platform,script) {
  const result = spawnSync(host,[path.join(out,platform+'.js'),path.join(__dirname,'native.js'),bundleFile,script],
    {encoding:'utf8',maxBuffer:4e9,timeout:300000});
  return result.stdout+result.stderr+(result.status===0 ? '' : `\nexit ${result.status ?? result.signal}\n`);
}

(async()=>{
  const different = {};
  for (const platform of ['ios','android']) {
    fs.writeFileSync(path.join(out,platform+'.js'),`globalThis.PLATFORM = '${platform}';\n`);
  }
  for (const {name,entry,run:code,babel} of entries) for (const platform of ['ios','android']) for (const mode of modes) {
    const script = path.join(out,name+'-run.js');
    fs.writeFileSync(script,code+';\n');
    const results = {};
    for (const engine of ['metro','rattle']) {
      const base = path.join(out,[name,platform,mode.name,engine].join('-'));
      let files;
      const built = await bundle({root:app,entry,platform,dev:!!mode.dev,minify:!!mode.minify,engine,workers:4,babel:babel && engine!=='metro',
        capture:({graph})=>{ files = graphOf(graph); }});
      fs.writeFileSync(base+'.js',built.code);
      const text = run(base+'.js',platform,script);
      fs.writeFileSync(base+'.txt',text);
      results[engine] = {files,lines:text.split('\n').filter(line=>!isKnown('lines',line,mode.name))};
    }
    const {metro,rattle} = results;
    const {same,problems} = compareGraphs(metro.files,rattle.files,mode.name);
    // Lines after a missing or added one say nothing, so stop at the first then.
    const aligned = metro.lines.length===rattle.lines.length;
    for (let i = 0, shown = 0;i<metro.lines.length && shown<(aligned ? 20 : 1);i++) {
      if (metro.lines[i]===rattle.lines[i]) continue;
      problems.push(`line ${i+1} of the run\n    Metro: ${metro.lines[i].slice(0,500)}\n    here:  ${rattle.lines[i]?.slice(0,500)}`);
      shown++;
    }
    if (!aligned) problems.push(`${rattle.lines.length} lines here`);
    console.log(`${problems.length ? 'DIFFERENT' : 'same'}  ${name} ${platform} ${mode.name}: ${same} requests, ${metro.lines.length} lines`);
    for (const problem of problems) console.log('  '+problem);
    if (problems.length) {
      different[name] ??= [];
      different[name].push(platform+' '+mode.name);
    }
  }
  if (only==='all') table.write(entries.map(({name,babel})=>({name,babel,different:different[name] ?? []})));
  // Metro leaves its workers behind.
  process.exit(Object.keys(different).length ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
