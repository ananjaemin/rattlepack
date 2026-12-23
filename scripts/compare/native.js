// A deterministic stand-in for React Native's native side. It runs before a
// bundle, in Node or in a bare Hermes runtime, and records what the bundle asks
// of the platform: native calls, rendered trees, logs and errors. Time only
// moves when nothing else is left to do, so two bundles that behave the same
// produce the same text.
/* global print, PLATFORM */
(function(global) {
  const lines = [];
  const seen = new Set();
  // A long screen ends in a hash, so what is not printed still has to match.
  let start = 0, hidden = 0, hash = 0;
  function record(...parts) {
    // Stack frames name places in the bundle, which differ by design.
    const line = parts.join(' ').replace(/(?:\\n|\n)\s+at (?:(?!\\n)[^\n])*/g,'');
    if (lines.length-start<5000) return lines.push(line);
    hidden++;
    for (let i = 0;i<line.length;i++) hash = (hash*31+line.charCodeAt(i))|0;
  }
  function section(name) {
    if (hidden) lines.push('and '+hidden+' more lines with hash '+hash);
    [start,hidden,hash] = [lines.length,0,0];
    lines.push('== '+name);
  }

  function text(value,depth = 0,path = []) {
    if (typeof value==='string') return JSON.stringify(value);
    if (typeof value==='function') return '[function]';
    if (typeof value!=='object' || value===null) return String(value);
    if (value instanceof Error) return '['+value.name+': '+value.message+']';
    if (path.includes(value)) return '[cycle]';
    if (value.__node) return '#'+value.__node;
    if (depth>8) return '[deep]';
    const next = path.concat([value]);
    if (Array.isArray(value)) return '['+value.map(item=>text(item,depth+1,next)).join(',')+']';
    if (value instanceof RegExp || value instanceof Date) return String(value);
    return '{'+Object.keys(value).map(key=>key+':'+text(value[key],depth+1,next)).join(',')+'}';
  }

  section('load');

  // Work queues.
  let now = 1000, nextId = 1;
  const tasks = [], timers = new Map();
  const timer = (kind,repeat)=>(callback,delay = 0,...args)=>{
    const id = nextId++;
    const wait = kind==='frame' ? 16 : Math.max(1,Number(delay) || 0);
    timers.set(id,{due:now+wait,every:repeat ? wait : 0,run:()=>callback(...(kind==='frame' ? [now] : args))});
    return id;
  };
  const clear = id=>{ timers.delete(id); };
  global.global = global;
  global.window = global;
  // Code that waits in a loop needs the clock to move.
  let reads = 0;
  const clock = ()=>++reads%1000 ? now : ++now;
  global.performance = {now:clock};
  global.setTimeout = timer('timeout');
  global.setInterval = timer('interval',true);
  global.requestAnimationFrame = timer('frame');
  global.clearTimeout = global.clearInterval = global.cancelAnimationFrame = clear;
  global.nativePerformanceNow = clock;
  const RealDate = Date;
  RealDate.now = ()=>1.7e12+clock();
  global.Date = new Proxy(RealDate,{
    construct:(target,args,self)=>Reflect.construct(target,args.length ? args : [RealDate.now()],self),
    apply:()=>String(new global.Date()),
  });
  let seed = 1;
  Math.random = ()=>{
    seed = seed*16807%2147483647;
    return seed/2147483647;
  };
  global.nativeRuntimeScheduler = {
    unstable_ImmediatePriority:1,unstable_UserBlockingPriority:2,unstable_NormalPriority:3,
    unstable_LowPriority:4,unstable_IdlePriority:5,
    unstable_scheduleCallback(priority,callback) {
      const task = {priority,callback,id:nextId++};
      tasks.push(task);
      return task;
    },
    unstable_cancelCallback(task) { task.callback = null; },
    unstable_shouldYield:()=>false,
    unstable_requestPaint() {},
    unstable_now:clock,
    unstable_getCurrentPriorityLevel:()=>3,
  };

  // Logs and errors.
  global.nativeLoggingHook = (message,level)=>record('log',level,message);
  global.RN$Bridgeless = true;
  global.RN$registerCallableModule = name=>record('callable',name);

  // Native modules. Every method exists, and the ones an app needs an answer
  // from are listed here.
  const pixels = {width:400,height:800,scale:2,fontScale:1};
  const emitter = {addListener(){},removeListeners(){}};
  const device = {Dimensions:{window:pixels,screen:pixels,windowPhysicalPixels:pixels,screenPhysicalPixels:pixels}};
  const constants = {
    PlatformConstants:{osVersion:'18.0',systemName:'iOS',interfaceIdiom:'phone',Version:35,Release:'15',
      Serial:'0',Fingerprint:'0',Model:'model',Brand:'brand',Manufacturer:'maker',uiMode:'normal',
      reactNativeVersion:{major:0,minor:89,patch:1,prerelease:null},isTesting:true,forceTouchAvailable:false},
    DeviceInfo:device,
    AppState:{initialAppState:'active'},
    SourceCode:{scriptURL:PLATFORM==='ios' ? 'file:///app/main.jsbundle' : 'assets://index.android.bundle'},
    I18nManager:{isRTL:false,doLeftAndRightSwapInRTL:true,localeIdentifier:'en_US'},
    StatusBarManager:{HEIGHT:20,DEFAULT_BACKGROUND_COLOR:0},
    SettingsManager:{settings:{}},
    BlobModule:{BLOB_URI_SCHEME:'blob',BLOB_URI_HOST:null},
    KeyboardObserver:{},
    ToastAndroid:{SHORT:0,LONG:1,TOP:49,BOTTOM:81,CENTER:17},
    DialogManagerAndroid:{buttonClicked:'buttonClicked',dismissed:'dismissed',buttonPositive:-1,
      buttonNegative:-2,buttonNeutral:-3},
    SampleTurboModule:{const1:true,const2:1,const3:'text'},
  };
  const answers = {
    'AppState.getCurrentAppState':success=>success({app_state:'active'}),
    'Appearance.getColorScheme':()=>'light',
    'StatusBarManager.getHeight':success=>success({height:20}),
    'NativeMicrotasksCxx.queueMicrotask':callback=>{ Promise.resolve().then(callback); },
    'NativePerformanceCxx.now':clock,
    'NativePerformanceCxx.getTimeOrigin':()=>0,
    'NativePerformanceCxx.getSupportedPerformanceEntryTypes':()=>[],
    'LinkingManager.getInitialURL':()=>Promise.resolve(null),
    'IntentAndroid.getInitialURL':()=>Promise.resolve(null),
    'ImageLoader.getSize':()=>Promise.resolve([10,10]),
    'ImageLoader.prefetchImage':()=>Promise.resolve(true),
    'AccessibilityManager.getCurrentBoldTextState':success=>success(false),
  };
  // Worklets and Reanimated install these from C++. No second runtime runs what
  // they schedule, but the worklets and values they pass are part of the record.
  const jsi = (name,own = {})=>new Proxy(own,{get:(target,key)=>target[key] ?? ((...args)=>{
    if (/^create.*Serializable/.test(key)) return {[key.replace(/^create/,'')]:args};
    record('call',name+'.'+String(key)+'('+args.map(item=>text(item)).join(',')+')');
  })});
  answers['WorkletsModule.installTurboModule'] = ()=>{
    global.__workletsModuleProxy = jsi('worklets',{runOnUISync:()=>undefined,getStaticFeatureFlag:()=>false,
      createShareable:(...args)=>({shareable:args}),createSynchronizable:value=>({synchronizable:value})});
    return true;
  };
  answers['ReanimatedModule.installTurboModule'] = ()=>{
    global.__reanimatedModuleProxy = jsi('reanimated',{getStaticFeatureFlag:()=>false,registerEventHandler:()=>1});
    return true;
  };
  for (const name of ['WORKLETS','REANIMATED']) {
    Object.defineProperty(global,'_'+name+'_VERSION_CPP',{get:()=>global['_'+name+'_VERSION_JS']});
  }
  const silent = /^(NativeMicrotasksCxx|NativePerformanceCxx)$/;
  const modules = new Map();
  function nativeModule(name) {
    if (modules.has(name)) return modules.get(name);
    // Unset flags keep the defaults of React Native.
    if (name==='NativeReactNativeFeatureFlagsCxx') return new Proxy({},{get:()=>()=>undefined});
    // An app without the developer tools does not have these.
    if (/^(FrameRateLogger|ReactDevTools.*|FuseboxReactDevToolsDispatcher)$/.test(name)) {
      return null;
    }
    const methods = {...emitter,getConstants:()=>constants[name] ?? {}};
    const module = new Proxy(methods,{
      get(target,key) {
        if (typeof key!=='string' || key==='then' || key==='$$typeof' || key==='toJSON') return undefined;
        if (target[key]) return target[key];
        target[key] = (...args)=>{
          const call = name+'.'+key;
          if (name==='ExceptionsManager') args = args.map(item=>item && typeof item==='object' ?
            {name:item.name,message:item.message,isFatal:item.isFatal} : item);
          if (!silent.test(name)) record('call',call+'('+args.map(item=>text(item)).join(',')+')');
          return answers[call]?.(...args);
        };
        return target[key];
      },
    });
    modules.set(name,module);
    return module;
  }
  global.__turboModuleProxy = name=>{
    seen.add(name);
    return nativeModule(name);
  };
  global.nativeModuleProxy = new Proxy({},{get:(_,name)=>typeof name==='string' ? nativeModule(name) : undefined});

  // Fabric.
  let nodes = 0;
  let dispatch;
  const trees = new Map(), changed = new Set();
  const make = (from,children,props = from.props)=>({...from,__node:++nodes,props,children});
  const box = [0,0,100,20,0,0];
  function show(node,indent) {
    const props = Object.keys(node.props ?? {}).map(key=>' '+key+'='+text(node.props[key])).join('');
    record(indent+'<'+node.view+props+'>');
    for (const child of node.children) show(child,indent+'  ');
  }
  const merge = (node,props)=>({...node.props,...props});
  function* walk(list) {
    for (const node of list) {
      yield node;
      yield* walk(node.children);
    }
  }
  function showChanged() {
    for (const root of changed) {
      record('tree',root);
      for (const node of trees.get(root)) show(node,'  ');
    }
    changed.clear();
  }

  // Events the platform sends without the user: the first layout and the insets.
  const mounted = new Set();
  // Android is not told about every handler, but React keeps them all.
  const handlers = node=>node.handle?.pendingProps ?? {};
  function mount(node) {
    const {tag,handle} = node, props = handlers(node);
    if (mounted.has(tag)) return;
    mounted.add(tag);
    const frame = {x:0,y:0,width:pixels.width,height:pixels.height};
    if (props.onLayout) timer('timeout')(()=>dispatch(handle,'topLayout',{layout:frame}));
    if (props.onInsetsChange) timer('timeout')(()=>dispatch(handle,'topInsetsChange',
      {frame,insets:{top:20,right:0,bottom:10,left:0}}));
  }
  global.nativeFabricUIManager = {
    createNode:(tag,view,root,props,handle)=>make({tag,view,root,props,handle},[]),
    cloneNode:node=>make(node,node.children.slice()),
    cloneNodeWithNewChildren:(node,children = [])=>make(node,children.slice()),
    cloneNodeWithNewProps:(node,props)=>make(node,node.children.slice(),merge(node,props)),
    cloneNodeWithNewChildrenAndProps:(node,children,props)=>
      make(node,props ? children.slice() : [],merge(node,props ?? children)),
    createChildSet:()=>[],
    appendChild(parent,child) { parent.children.push(child); return parent; },
    appendChildToSet(set,child) { set.push(child); },
    completeRoot(root,set) {
      record('commit',root);
      trees.set(root,set);
      changed.add(root);
      for (const node of walk(set)) mount(node);
    },
    registerEventHandler(handler) { dispatch = handler; },
    measure(node,callback) { callback(...box); },
    measureInWindow(node,callback) { callback(...box.slice(0,4)); },
    measureLayout(node,relative,fail,success) { success(...box.slice(0,4)); },
    getBoundingClientRect:()=>box.slice(0,4),
    findNodeAtPoint(node,x,y,callback) { callback(null); },
    compareDocumentPosition:()=>0,
    configureNextLayoutAnimation(config,done) { record('layoutAnimation',text(config)); done(); },
    dispatchCommand:(node,name,args)=>record('command',node.view,name,text(args)),
    setNativeProps:(node,props)=>record('setNativeProps',node.view,text(props)),
    sendAccessibilityEvent:(node,type)=>record('accessibility',node.view,type),
    setIsJSResponder() {},
    unstable_DefaultEventPriority:32,unstable_DiscreteEventPriority:2,unstable_ContinuousEventPriority:8,
    unstable_IdleEventPriority:268435456,unstable_getCurrentEventPriority:()=>32,
  };
  global.nativeCallSyncHook = ()=>undefined;
  global.__nativeComponentRegistry__hasComponent = ()=>true;

  // Rendering. Tasks run one at a time, with room for promises in between.
  const attempt = (label,run)=>{
    try { return run(); } catch (error) { record('throw',label,text(error)); }
  };
  async function settle(until) {
    // Lists that load more at the end never settle.
    for (let step = 0;step<1000;step++) {
      reads = 0;
      for (let i = 0;i<40;i++) await null;
      if (tasks.length) {
        tasks.sort((a,b)=>a.priority-b.priority || a.id-b.id);
        const task = tasks.shift();
        const more = task.callback && attempt('task',()=>task.callback(false));
        if (typeof more==='function') tasks.push({...task,callback:more});
        continue;
      }
      let first;
      for (const [id,item] of timers) if (!first || item.due<first[1].due) first = [id,item];
      if (!first || first[1].due>until) break;
      const [id,item] = first;
      now = item.due;
      if (item.every) item.due += item.every; else timers.delete(id);
      attempt('timer',item.run);
    }
    now = Math.max(now,until);
    showChanged();
  }
  global.__compare = async function(only) {
    try {
      const registry = global.RN$AppRegistry;
      await settle(now+50);
      const keys = only ?? registry?.getAppKeys() ?? [];
      let root = 1;
      for (const key of keys) {
        section(key);
        nodes = 0;
        attempt('run',()=>registry.runApplication(key,{rootTag:root,initialProps:{},fabric:true},1));
        await settle(now+1000);
        // Press what can be pressed, one at a time.
        const targets = [...walk([...trees.values()].flat())].filter(node=>handlers(node).onClick).slice(0,20);
        for (const {tag,handle} of targets) {
          record('press',tag);
          attempt('press',()=>dispatch(handle,'topClick',{}));
          await settle(now+300);
        }
        attempt('stop',()=>global.RN$stopSurface?.(root));
        await settle(now+50);
        // A screen left running must not write into the next one.
        timers.clear();
        tasks.length = 0;
        trees.clear();
        changed.clear();
        mounted.clear();
        root += 10;
      }
    } catch (error) { record('throw','compare',text(error)); }
    // The order depends on when each module is first needed.
    section('modules');
    for (const name of [...seen].sort()) record(name);
    for (const line of lines) print(line);
  };
})(globalThis);
