'use strict';

// Keep only transformed modules, keyed by Metro's complete transform key.
// The resolver and linker still run on each build. Disk stores stay authoritative
// on a miss. Scope this cache to one trusted app and one configuration.
class TransformCache {
  constructor(limit = 2048) {
    this.limit = limit;
    this.entries = new Map();
    this.name = 'Rattlepack';
    this.hits = 0;
    this.outputKeys = new WeakMap();
  }
  get(key) {
    const id = key.toString('hex');
    const record = this.entries.get(id);
    if (record === undefined) return null;
    this.entries.delete(id);
    this.entries.set(id, record);
    this.hits++;
    return record;
  }
  set(key, record) {
    const id = key.toString('hex');
    this.entries.delete(id);
    this.entries.set(id, record);
    if (record?.output) this.outputKeys.set(record.output, id);
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value);
  }
  clear() {
    this.entries.clear();
    this.outputKeys = new WeakMap();
    this.linked = this.mapped = undefined;
  }
}

module.exports = {TransformCache};
