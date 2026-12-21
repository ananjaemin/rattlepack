'use strict';

// This function is serialized into a trusted development bundle. Keep it
// independent of Node, CommonJS and the enclosing scope.
function install(global) {
  global.__rattleApply = function apply(update) {
    try {
      const prefix = global.__METRO_GLOBAL_PREFIX__ || '';
      const accept = global[prefix + '__accept'];
      const metro = global[prefix + '__r'];
      if (typeof accept !== 'function' || !Array.isArray(update.modules)) return false;
      const registry = metro && metro.getModules && metro.getModules();
      const inverse = update.inverseDependencies;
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
        Function('__d', code)(capture);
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
  return ';(' + install.toString() + ')(globalThis);\n';
}

module.exports = {runtimeSource};
