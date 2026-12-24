'use strict';

// Most of a project's Babel plugins lower syntax that SWC lowers as well, and
// the others have nothing to do in most files. This knows the plugins that
// React Native's and Expo's presets and common apps use, and what a file has to
// mention before each of them changes it. A file then only goes through the
// plugins that do something in it, or straight to the SWC path that apps
// without Babel use. Anything unknown, such as another plugin or option, sends
// the file through the project's whole configuration.

const quoted = text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const words = names=>RegExp('\\b(?:'+names.map(quoted).join('|')+')\\b');
const never = ()=>false;
const always = ()=>true;
const all = 'all';
const mentions = regex=>()=>regex;
const only = (...names)=>options=>Object.keys(options).some(name=>!names.includes(name)) && all;
const inApp = (options,{dependency})=>!dependency && always;

// react-native-worklets compiles functions with a directive, classes with a
// marker, and the callbacks of these calls.
const worklets = RegExp(/['"`]worklet|__worklet(?:Class|ContextObject)\b|\b_WORKLETS_BUNDLE_MODE_ENABLED\b|\bGesture\s*\./.source+
  /|\.\s*(?:withCallback|custom|progressAnimation)\b/.source+
  '|'+words(['createWorkletRuntime','createAnimatedPropAdapter','createShareable','registerCustomSerializable','useHandler',
    'executeOnUIRuntimeSync','withTiming','withSpring','withDecay','withRepeat','useDerivedValue','useFrameCallback',
    'useAnimatedStyle','useAnimatedProps','useAnimatedScrollHandler','useAnimatedReaction']).source+
  /|\buse(?:Tap|Pan|Pinch|Rotation|Fling|LongPress|Native|Manual|Hover)Gesture\b|\b(?:run|schedule)On(?:UI|Runtime)/.source);
// A later version can add names. They come from these packages.
const checkedWorklets = [0,15];
const anyWorklet = /[wW]orklet|react-native-(?:reanimated|gesture-handler)/;

// In development it warns about a shared value in an inline style.
const inlineStyle = source=>/\bstyle\s*=/.test(source) && /\.\s*value\b/.test(source);

// The compiler only looks at components and hooks, which use one of these.
const hooks = /\buse[A-Z0-9]|\buse\s*\(|['"]use (?:memo|forget)\b/;
const markup = /<\s*[A-Za-z_$>]|\b(?:component|hook)\s/;

// Every entry gets the plugin's options and answers with false when SWC does
// its work, with a pattern or function that finds the files Babel has to run it
// for, or with `all` when it only works along with the project's other plugins.
const plugins = {
  // A class body is always strict and a function is not. Apps rely on it: Rocket.Chat
  // assigns to a getter in a constructor. SWC makes its functions strict too.
  'transform-classes':mentions(/\bclass(?=[\s{<\/])/),
  // Types, modules and syntax, which SWC lowers for the same engine.
  'transform-flow-strip-types':only(),
  'transform-flow-enums':only(),
  'transform-typescript':only('isTSX','allExtensions','allowNamespaces'),
  'transform-block-scoping':only(),
  'transform-class-properties':({loose})=>!loose && all,
  'transform-class-static-block':never,
  'transform-private-methods':never,
  'transform-private-property-in-object':never,
  'transform-async-generator-functions':never,
  'transform-async-to-generator':never,
  'transform-unicode-property-regex':mentions(/\\p\{/i),
  // Presets lower these for the engine before Hermes V1. Every React Native
  // version this supports has Hermes V1, which runs them as they are.
  'transform-destructuring':never,
  'transform-object-rest-spread':never,
  'transform-parameters':never,
  'transform-unicode-regex':mentions(/\\p\{/i),
  'transform-named-capturing-groups-regex':mentions(/\(\?<[^=!]/),
  // Packages compiled for older engines name a global that this imports.
  'transform-runtime':({corejs,regenerator=true})=>corejs ? all : regenerator && words(['regeneratorRuntime']),
  'transform-export-namespace-from':never,
  'proposal-export-default-from':never,
  'transform-modules-commonjs':({lazy})=>lazy===true ? all : typeof lazy==='function' && ((source,file)=>{
    for (const [,,name] of source.matchAll(/(['"])([^'"\n]+)\1/g)) if (lazy(name,file)) return true;
    return false;
  }),
  // SWC rejects the ones this pattern misses.
  'proposal-decorators':mentions(/^[ \t]*@[A-Za-z_$]/m),
  'transform-react-jsx':({runtime,importSource='react'})=>(runtime!=='automatic' || importSource!=='react') && all,
  'transform-react-jsx-source':mentions(/<\s*[A-Za-z_$>]/),
  'transform-react-jsx-self':mentions(/<\s*[A-Za-z_$>]/),
  'transform-react-pure-annotations':never,
  'transform-react-display-name':mentions(/\bcreate(?:React)?Class\b/),
  // The compiler leaves out node_modules unless a project asks for them.
  'react-forget':({sources,compilationMode='infer',environment},{dependency})=>{
    if (sources!==undefined || compilationMode==='all' || environment?.hookPattern) return always;
    return !dependency && ((source,file)=>hooks.test(source) || !file.endsWith('.ts') && markup.test(source));
  },
  'react-refresh':()=>always,
  'inline-platform':never,

  'expo-define-globals':options=>RegExp(Object.keys(options).filter(name=>!inlined.has(name)).map(name=>
    name.startsWith('typeof ') ? '\\btypeof\\s+'+quoted(name.slice(7))+'\\b' : '\\b'+quoted(name.split('.').at(-1))+'\\b').join('|') || '^\\b$'),
  'expo-minify-platform-select':never,
  'expo-inline-manifest-plugin':mentions(/\bAPP_MANIFEST\b/),
  'expo-router':mentions(/\bEXPO_ROUTER_/),
  // Both only look at the app's own routes.
  'expo-server-metadata':inApp,
  'expo-server-data-loaders':inApp,
  'expo-client-references':mentions(/\buse server\b/),
  'expo-use-dom-directive':mentions(/\buse dom\b/),
  'expo-environment-restricted-imports-plugin':mentions(/\b(?:server|client)-only\b/),
  'expo-detect-dynamic-exports':never,
  'expo-import-meta-transform':mentions(/\bimport\s*\.\s*meta\b/),
  'expo-lazy-decorators':mentions(/^[ \t]*@[A-Za-z_$]/m),
  'expo-lazy-class-properties':never,
  'expo-lazy-private-methods':never,
  'expo-lazy-private-property-in-object':never,
  'expo-inline-or-reference-env-vars':mentions(/\bEXPO_PUBLIC_/),
  'expo-ui':mentions(/['"]@expo\/ui['"]/),
  'warn-on-deep-imports':mentions(/['"]react-native\//),
  'fix-hermes-v1-async-arrow-rest-pattern':()=>source=>/\basync\b/.test(source) && /\.\.\.\s*[[{]/.test(source),
  'react-native-codegen':mentions(/\bcodegenNative/),

  'worklets':({substituteWebPlatformChecks:web},{dev,workletsVersion})=>{
    if (web===true) return always;
    const [major,minor] = (workletsVersion() ?? '').split('.').map(Number);
    const checked = major===checkedWorklets[0] && minor<=checkedWorklets[1];
    return (source,file)=>worklets.test(source) || dev && inlineStyle(source) || !checked && (anyWorklet.test(source) || anyWorklet.test(file));
  },
  'transform-remove-console':mentions(/\bconsole\b/),
  'transform-inline-environment-variables':({include})=>include ? words([include].flat()) : /\bprocess\b/,
  'module-resolver':({alias={},cwd,loglevel,...other})=>{
    if (Object.keys(other).length || Array.isArray(alias)) return always;
    const names = Object.keys(alias);
    if (names.some(name=>/^\^|\$$/.test(name))) return always;
    return names.length>0 && RegExp('[\'"`](?:'+names.map(quoted).join('|')+')[/\'"`]');
  },
};
// The SWC path replaces these itself.
const inlined = new Set(['__DEV__','process.env.NODE_ENV','Platform.OS']);

// These depend on what the other plugins make of the file.
const together = new Set(['transform-classes','transform-modules-commonjs','proposal-decorators','expo-lazy-decorators']);
// These leave attributes in JSX that only Babel's transform knows.
const withMarkup = new Set(['transform-react-jsx-source','transform-react-jsx-self']);

// Presets add these two without a name.
const unnamed = {
  'ExportDefaultDeclaration,ExportNamedDeclaration,Program':'react-native-codegen',
  'ArrowFunctionExpression,ExportDefaultDeclaration,FunctionDeclaration,FunctionExpression,Program,VariableDeclaration':'react-refresh',
};
const presets = /\/(?:babel-preset-expo|expo\/internal\/babel-preset|@react-native\/babel-preset)\b[^$]*\$\d+(?:\$\d+)?$/;

function name({key,visitor}) {
  if (Object.hasOwn(plugins,key) || key.startsWith('syntax-')) return key;
  if (/\/react-refresh\/(?:babel\.js|cjs\/react-refresh-babel\.\w+\.js)$/.test(key.replaceAll('\\','/'))) return 'react-refresh';
  if (!presets.test(key.replaceAll('\\','/'))) return null;
  return unnamed[Object.keys(visitor).filter(type=>!type.startsWith('_')).sort().join()] ?? null;
}

const compiled = [new WeakMap(),new WeakMap()];
function triggerOf(plugin,project) {
  const known = compiled[+project.dependency];
  if (!known.has(plugin)) {
    const key = name(plugin);
    known.set(plugin,key===null ? all : !key.startsWith('syntax-') && plugins[key](plugin.options ?? {},project));
  }
  return known.get(plugin);
}

// The plugins Babel has to run for this file, or null for all of them. The rest
// is what the SWC path has to know about the ones that are left out.
function shortcut(resolved,source,file,project) {
  if (!resolved || resolved.presets?.length || Object.keys(resolved.assumptions ?? {}).length) return null;
  const needed = new Set();
  for (const plugin of resolved.plugins) {
    const trigger = triggerOf(plugin,project);
    if (!trigger) continue;
    if (trigger===all) return null;
    if (typeof trigger==='function' ? !trigger(source,file) : !trigger.test(source)) continue;
    if (together.has(plugin.key)) return null;
    needed.add(plugin);
  }
  const markup = resolved.plugins.some(plugin=>needed.has(plugin) && withMarkup.has(plugin.key));
  const keys = new Set(resolved.plugins.map(plugin=>plugin.key));
  // Bundle mode moves a worklet to another file. SWC would then drop imports
  // that only the worklet used, which Babel's plugin still counts as used.
  const erased = /\.tsx?$/.test(file) && [...needed].some(({key,options})=>key==='worklets' && options?.bundleMode);
  return {
    plugins:needed.size ? resolved.plugins.filter(plugin=>needed.has(plugin) || plugin.key.startsWith('syntax-') ||
      markup && plugin.key==='transform-react-jsx' || erased && plugin.key==='transform-typescript') : [],
    erased,
    // Without it, Babel leaves class fields as they are.
    looseFields:keys.has('transform-class-properties'),
    platform:{origin:keys.has('inline-platform'),name:keys.has('expo-minify-platform-select')},
  };
}

// A guess, without the configuration, at whether Babel has to run for a file.
// It only decides which worker gets the file.
const likely = (source,file)=>!/[/\\]node_modules[/\\]/.test(file) || worklets.test(source);
module.exports = {shortcut,likely};
