'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {at} = require('../transform/calls.cjs');

// Runs Tailwind with the plugins of its command line, which is what NativeWind
// calls, and NativeWind's own conversion.
const {manifest,inlineRem} = JSON.parse(process.argv[2]);
function setup() {
  const nativewind = createRequire(manifest);
  const tailwind = createRequire(nativewind.resolve('tailwindcss/package.json'));
  const {version} = tailwind('./package.json');
  if (!version.startsWith('3.')) throw Error('NativeWind 4 needs Tailwind CSS 3, found tailwindcss '+version);
  const {loadPostcss,loadPostcssImport,loadAutoprefixer} = tailwind('./lib/cli/build/deps');
  const plugin = tailwind('./lib/index.js');
  const {resolveDefaultConfigPath} = tailwind('./lib/util/resolveConfigPath');
  const glob = tailwind('fast-glob');
  const {cssToReactNativeRuntime} = nativewind('react-native-css-interop/css-to-rn');
  const {cssToReactNativeRuntimeOptions} = require(path.join(path.dirname(manifest),'dist/metro/common.js'));

  const presets = config => [config,...(config.presets ?? []).flatMap(presets)];
  function readConfig() {
    const file = resolveDefaultConfigPath();
    const config = file ? tailwind('./loadConfig')(file) : {};
    if (!presets(config).some(preset=>preset.nativewind))
      throw Error('Tailwind CSS is not configured with the NativeWind preset. Add require("nativewind/preset") to the presets in '+
        (file ? path.basename(file) : 'tailwind.config.js'));
    return config;
  }

  // NativeWind writes numbers with three decimals and leaves out what is empty.
  function stringify(value) {
    if (typeof value==='number') return String(Math.round(value*1000)/1000);
    if (value===null || value===undefined) return 'null';
    if (typeof value!=='object') return JSON.stringify(value);
    if (Array.isArray(value)) return '['+value.map(item=>item===null || item===undefined ? '' : stringify(item)).join(',')+']';
    return '{'+Object.entries(value).filter(([,item])=>item!==null && item!==undefined)
      .map(([key,item])=>(key==='__proto__' ? '["__proto__"]' : JSON.stringify(key))+':'+stringify(item)).join(',')+'}';
  }

  // Every directory below, because a new file can use a class too.
  const generated = ['**/node_modules','**/.*','**/Pods','**/build'];
  function below({dir,glob:pattern}) {
    return [dir,...glob.sync(pattern,{cwd:dir,absolute:true}),
      ...pattern.includes('**') ? glob.sync('**',{cwd:dir,absolute:true,onlyDirectories:true,ignore:generated}) : []];
  }

  const imported = 'tailwindcss/';
  const postcss = loadPostcss();
  // Tailwind resolves these by itself.
  const keep = root=>root.walkAtRules('import',rule=>{
    if (!rule.params.slice(1).startsWith(imported)) return;
    rule.after(postcss.comment({text:'keep '+rule.params}));
    rule.remove();
  });
  const restore = root=>root.walkComments(rule=>{
    if (!rule.text.startsWith('keep ')) return;
    rule.after(postcss.atRule({name:'import',params:rule.text.slice(5)}));
    rule.remove();
  });

  return async file => {
    let result;
    try {
      result = await postcss([keep,loadPostcssImport()(),restore,plugin(),loadAutoprefixer()])
        .process(fs.readFileSync(file,'utf8'),{from:file,map:false});
    } catch (error) {
      if (error.name!=='CssSyntaxError') throw error;
      throw Error(at(error.file ?? file,{line:error.line,column:error.column-1})+error.reason);
    }
    // Tailwind has just loaded it again if it changed.
    const {important} = readConfig();
    const data = cssToReactNativeRuntime(result.css,{...cssToReactNativeRuntimeOptions,inlineRem,
      selectorPrefix:typeof important==='string' ? important : undefined});
    const inputs = new Set([file,tailwind.resolve('./package.json')]);
    for (const message of result.messages) {
      if (message.type==='dependency') inputs.add(message.file);
      if (message.type==='dir-dependency') for (const input of below(message)) inputs.add(input);
    }
    return {data:stringify(data),inputs:[...inputs]};
  };
}

let compile, work = Promise.resolve();
const idle = setTimeout(()=>process.disconnect(),5*60*1000);
process.on('message',({id,file})=>{
  idle.refresh();
  work = work.then(()=>{
    compile ??= setup();
    return compile(file);
  }).then(result=>process.send({id,...result}),error=>process.send({id,error:error.message}));
});
process.on('disconnect',()=>process.exit());
