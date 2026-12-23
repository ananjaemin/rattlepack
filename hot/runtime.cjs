'use strict';

// The text of an update. The app evaluates it, and the debugger asks the server
// for it, so both need the same.
function evaluated(code, url) {
  return '(function(__d){' + code + '\n})\n//# sourceMappingURL=' + url + '.map';
}

// This function is serialized into a trusted development bundle. Keep it
// independent of Node, CommonJS and the enclosing scope.
function install(global, evaluated) {
  // The error handler and the debugger name an update after its address, which
  // tells the server where to look.
  function load(code, url) {
    const evaluate = global.globalEvalWithSourceUrl;
    const factory = evaluate && evaluate(evaluated(code, url), url + '.js');
    return typeof factory === 'function' ? factory : Function('__d', code);
  }
  global.__rattleApply = function apply(update, address) {
    try {
      const prefix = global.__METRO_GLOBAL_PREFIX__ || '';
      const accept = global[prefix + '__accept'];
      const metro = global[prefix + '__r'];
      if (typeof accept !== 'function' || !Array.isArray(update.modules)) return false;
      const registry = metro && metro.getModules && metro.getModules();
      const inverse = update.inverseDependencies;
      // What an edited module imports for the first time. It runs when that does.
      for (const [id, code] of update.added || []) {
        if (!registry || registry.has(id)) continue;
        load(code, address + id)(global[prefix + '__d']);
        if (!registry.has(id)) return false;
      }
      const pending = new Map();
      for (const [id, code] of update.modules) {
        if (!Number.isSafeInteger(id) || id < 0 || pending.has(id) ||
            typeof code !== 'string' || !Array.isArray(inverse[id]) ||
            (registry && !registry.has(id))) return false;
        // Capture without replacing global.__d. Compile the entire batch
        // before letting Metro run dispose handlers or React Refresh.
        let calls = 0;
        const capture = (factory, defined, deps) => {
          calls++;
          if (defined === id && typeof factory === 'function' && Array.isArray(deps)) {
            pending.set(id, {factory, deps});
          }
        };
        load(code, address + id)(capture);
        if (calls !== 1 || !pending.has(id)) return false;
      }
      for (const [id, {factory, deps}] of pending) {
        if (accept(id, factory, deps, inverse) === false) return false;
        // Metro 0.88 returns undefined even when no boundary accepted.
        if (registry && registry.get(id).factory !== factory) return false;
      }
      return true;
    } catch (error) {
      global.console?.error?.('[Rattlepack] Hot update failed', error);
      return false;
    }
  };
}

function runtimeSource() {
  return ';(' + install.toString() + ')(globalThis,' + evaluated.toString() + ');\n';
}

// Serialized as well. `ids` holds the module IDs of what React Native provides.
function connect(global, ids) {
  const load = id => id == null ? null : global.__r(id).default;
  global.__rattleReload = () => load(ids.DevSettings).reload();
  global.__rattleClear = () => {
    // Only iOS has the first one.
    const redBox = load(ids.NativeRedBox);
    if (redBox?.dismiss) redBox.dismiss();
    else load(ids.NativeExceptionsManager)?.dismissRedbox?.();
    load(ids.LogBox)?.clearAllLogs();
  };
  // Native code calls setup after the bundle ran. Our WebSocket owns updates,
  // so avoid opening a competing Metro /hot connection.
  const metro = load(ids.HMRClient);
  if (metro) metro.setup = metro.enable = metro.disable = metro.registerBundle = () => {};
}

function hooksSource(ids) {
  return '(' + connect.toString() + ')(globalThis,' + JSON.stringify(ids) + ');\n';
}

module.exports = {runtimeSource, hooksSource, evaluated};
