'use strict';

const vm = require('node:vm');
const assert = require('node:assert/strict');

// Exercise the template's actual setup-env, React, registry and app entry
// without a device. Only the native bridge and scheduling are test doubles.
function execute(code,platform) {
  const pixels = {width:400,height:800,scale:2,fontScale:1};
  const constants = {osVersion:'18.0',Version:35,reactNativeVersion:{major:0,minor:89,patch:1},
    isTesting:true,uiMode:'normal',Dimensions:{window:pixels,screen:pixels},
    windowPhysicalPixels:pixels,screenPhysicalPixels:pixels};
  const emitter = {addListener(){},removeListeners(){}};
  const native = {
    RNGestureHandlerModule:{...emitter,install:()=>true},RNCallKeep:emitter,
    RNDeviceInfo:{...emitter,getConstants:()=>({}),hasSystemFeatureSync:()=>false},
    RNLocalize:{getLocales:()=>[{languageTag:'en',languageCode:'en',isRTL:false}]},
    SampleTurboModule:{...emitter,getConstants:()=>({})},
    ImageLoader:{...emitter,prefetchImage:()=>Promise.resolve(true)},
    BlobModule:{...emitter,getConstants:()=>({})},
    SoundManager:emitter,Vibration:emitter,Clipboard:emitter,KeyboardObserver:emitter,
    AppState:{...emitter,getConstants:()=>({initialAppState:"active"}),getCurrentAppState(){}},
    Networking:emitter,WebSocketModule:emitter,Timing:{createTimer(){},deleteTimer(){}},
    UIManager:{getConstants:()=>({}),getConstantsForViewManager:()=>({})},
    SettingsManager:{getConstants:()=>({settings:{}})},
    NativePerformanceCxx:{getSupportedPerformanceEntryTypes:()=>[],now:()=>1,getTimeOrigin:()=>0,
      clearMarks(){},clearMeasures(){}},
    PlatformConstants:{getConstants:()=>constants},
    SourceCode:{getConstants:()=>({scriptURL:'http://127.0.0.1:8081/index.bundle?platform='+platform})},
    DeviceInfo:{getConstants:()=>constants},
    DevSettings:{...emitter,reload(){},onFastRefresh(){}},
  };
  const ctx = {nativeFabricUIManager:{},nativeModuleProxy:native,console:{...console},performance,setTimeout:()=>0,
    clearTimeout(){},setImmediate:()=>0,nativeLoggingHook(){},nativePerformanceNow:()=>1,queueMicrotask};
  vm.runInNewContext(code,ctx,{filename:platform+'.bundle',timeout:10000,displayErrors:false});
  return ctx;
}

function checkRegistration(code,platform,appName='HelloWorld') {
  const ctx = execute(code,platform);
  assert.ok(ctx.RN$AppRegistry.getAppKeys().includes(appName),'App did not register');
  return ctx;
}

module.exports = {checkRegistration,execute};
if (require.main === module) {
  checkRegistration(require('node:fs').readFileSync(process.argv[2],'utf8'),process.argv[3]);
  console.log('Application registered:',process.argv[3]);
}
