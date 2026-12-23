'use strict';

// Serialized into the bundle. The production path does not include hot code.
function boot(g, installHot) {
  g.global = g;
  g.__DEV__ = !!installHot;
  g.__METRO_GLOBAL_PREFIX__ = '';
  g.__BUNDLE_START_TIME__ = typeof g.nativePerformanceNow === 'function'
    ? g.nativePerformanceNow() : Date.now();
  if (!g.process) g.process = {};
  if (!g.process.env) g.process.env = {};
  g.process.env.NODE_ENV = installHot ? 'development' : 'production';

  const records = new Map();
  g.__d = (factory, id, deps, name) => {
    if (records.has(id)) throw Error('Duplicate module ' + id);
    records.set(id, {factory, id, deps, name, instance:null});
  };
  function define(exports,key,get) {
    // An object holds several getters.
    if (typeof key==='object') {
      for (const name in key) define(exports,name,Object.getOwnPropertyDescriptor(key,name).get);
      return;
    }
    return get ? Object.defineProperty(exports,key,{enumerable:true,get}) :
      Object.defineProperty(exports,'__esModule',{value:true});
  }
  if (!installHot) g.__p = (factory,id,deps,esmDeps) => {
    // ESM factories carry an extra marker before the linker-supplied ID.
    if (esmDeps) { id = deps; deps = esmDeps; }
    g.__d((global,load,d,a,mod,exports) => {
      if (esmDeps) define(exports);
      function require(slot,helper) {
        return arguments.length===2 ? helper._(load(deps[slot])) : load(deps[slot]);
      }
      factory(require,mod,exports,define);
    },id,deps);
  };
  // As in Metro, an error that leaves the outermost module goes to ErrorUtils,
  // where React Native and crash reporters listen, and the bundle goes on.
  let loading = false;
  function load(id) {
    const record = records.get(id);
    if (record && record.instance) return record.instance.exports;
    if (loading || !g.ErrorUtils) return start(id);
    loading = true;
    try { return start(id); }
    catch (error) {
      if (error && error.missing===id) throw error;
      g.ErrorUtils.reportFatalError(error);
    }
    finally { loading = false; }
  }
  // Leaves the error to the caller, also when modules it loads throw.
  function attempt(id) {
    const outer = loading;
    loading = true;
    try { return start(id); } finally { loading = outer; }
  }
  function start(id) {
    const record = records.get(id);
    if (!record) throw Error('Unknown module ' + id);
    if (record.instance) return record.instance.exports;
    if (record.failed) throw record.failed.error;
    // Publish the partial exports before invoking any circular dependency.
    const mod = record.instance = {id, exports:{}};
    try {
      if (hot) hot(record, mod);
      else {
        execute(record, mod);
        record.factory = record.deps = null;
      }
      return mod.exports;
    } catch (error) {
      record.instance = null;
      record.failed = {error};
      throw error;
    }
  }
  function execute(record, mod) {
    const factory = record.factory;
    factory(g, load, getDefault, getNamespace, mod, mod.exports, record.deps);
  }
  function getDefault(id) {
    const value = load(id);
    return value && value.__esModule ? value.default : value;
  }
  function getNamespace(id) {
    const value = load(id);
    return value && value.__esModule ? value : Object.assign({}, value, {default:value});
  }
  g.__r = load;
  // Worklets starts its runtimes with a __r that does nothing, to skip the app.
  // Metro's polyfills do not go through __r, so they do run there.
  g.__s = load;
  const hot = installHot && installHot(g, records, attempt, execute);
}

function development(g, records, load, execute) {
  g.__r.getModules = () => records;
  g.$RefreshReg$ = () => {};
  g.$RefreshSig$ = () => type => type;
  let scheduled = false;

  // Only all-component exports form a boundary. Avoid invoking arbitrary
  // lazy CommonJS getters, including the React Native public API.
  function boundary(refresh, value, label) {
    if (!refresh || !value) return null;
    if (refresh.isLikelyComponentType(value)) {
      refresh.register(value, label);
      return 'component';
    }
    if (typeof value !== 'object') return null;
    const keys = Object.keys(value).filter(k => k !== '__esModule').sort();
    if (!keys.length) return null;
    for (const key of keys) {
      if (!value.__esModule && Object.getOwnPropertyDescriptor(value,key).get) return null;
      if (!refresh.isLikelyComponentType(value[key])) return null;
    }
    for (const key of keys) refresh.register(value[key],label + ':' + key);
    return JSON.stringify(keys);
  }

  g.__accept = (id, factory, deps, inverse) => {
    const changed = records.get(id);
    if (!changed) return false;
    const active = new Set(), plan = new Set();
    // Validate every live path before running dispose callbacks. Reload
    // for cycles, modules that failed or entry points with no accepting boundary.
    function visit(key) {
      const record = records.get(key);
      if (!record || record.failed || active.has(key)) return false;
      if (!record.instance || plan.has(record)) return true;
      active.add(key);
      plan.add(record);
      if (!record.accept && !record.signature) {
        const parents = inverse[key];
        if (!parents || !parents.length || !parents.every(visit)) return false;
      }
      active.delete(key);
      return true;
    }
    if (!visit(id)) return false;
    const signatures = new Map();
    for (const record of plan) {
      signatures.set(record,record.signature);
      const data = {};
      if (record.dispose) record.dispose(data);
      record.data = data;
      record.instance = null;
    }
    changed.factory = factory;
    changed.deps = deps;
    for (const record of plan) {
      load(record.id);
      const previous = signatures.get(record);
      if (previous && previous !== record.signature) return false;
      if (record.accept) record.accept();
    }
    const refresh = g.__ReactRefresh;
    if (refresh && plan.size && !scheduled) {
      scheduled = true;
      g.setTimeout(() => {
        scheduled = false;
        refresh.performReactRefresh();
      },0);
    }
    return true;
  };

  return (record, mod) => {
    const refresh = g.__ReactRefresh;
    const reg = g.$RefreshReg$, sig = g.$RefreshSig$;
    const label = 'rp:' + record.id;
    record.accept = record.dispose = record.signature = null;
    mod.hot = {
      data:record.data,
      accept(callback) { record.accept = callback || (()=>{}); },
      dispose(callback) { record.dispose = callback; },
    };
    if (refresh) {
      g.$RefreshReg$ = (type,name) => refresh.register(type,label + '/' + name);
      g.$RefreshSig$ = refresh.createSignatureFunctionForTransform;
    }
    try {
      execute(record, mod);
      record.signature = boundary(refresh,mod.exports,label);
    } finally {
      g.$RefreshReg$ = reg;
      g.$RefreshSig$ = sig;
    }
  };
}

function prelude(dev, extra = '') {
  return ';(' + boot.toString() + ')(globalThis,' + (dev ? development.toString() : 'null') + ');\n' + extra;
}

module.exports = {prelude};
