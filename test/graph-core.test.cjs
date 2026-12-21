const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

function graph(t, edges, changes = [], expectedStatus = 0) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'graph core-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const file = path.join(dir, 'edges.tsv');
  fs.writeFileSync(file, edges);
  const run = spawnSync(binary, ['graph-core', file, ...changes.map(String)], {
    encoding: 'utf8', timeout: 10000,
  });
  if (run.error) throw run.error;
  assert.equal(run.status, expectedStatus, run.stderr);
  if (expectedStatus !== 0) {
    assert.equal(run.stdout, '');
    return;
  }
  return JSON.parse(run.stdout);
}

test('native graph traverses import order and invalidates a diamond once', t => {
  const edges = '0\t2\n0\t1\n0\t2\n1\t3\n2\t3\n2\t4\n4\t\n';
  assert.deepEqual(graph(t, edges, [3, 3]), {
    order: [0, 2, 3, 4, 1], affected: [3, 1, 2, 0], cycles: [],
  });
  assert.deepEqual(graph(t, edges, [4, 1]).affected, [4, 1, 2, 0]);
});

test('native graph separates connected SCCs and excludes unreachable importers', t => {
  const edges = '0\t1\n1\t2\n2\t1\n2\t3\n3\t4\n4\t3\n4\t5\n5\t5\n6\t0\n6\t6\n';
  assert.deepEqual(graph(t, edges, [4, 6]), {
    order: [0, 1, 2, 3, 4, 5], affected: [4, 3, 2, 1, 0], cycles: [[1, 2], [3, 4], [5]],
  });
});

test('native graph accepts a single isolated entry and rejects malformed ids', t => {
  assert.deepEqual(graph(t, '0\t'), {order: [0], cycles: [], affected: []});
  for (const bad of ['', '0 1', '1\t1', '0\t2', '0\t-1', '0\t1\t2', '0\t999999999999999999999']) {
    graph(t, bad, [], 2);
  }
  graph(t, '0\t', [1], 2);
});

test('native graph handles long chains without recursion', t => {
  const n = 12000;
  const edges = Array.from({length: n - 1}, (_, i) => i + '\t' + (i + 1)).join('\n');
  const result = graph(t, edges, [n - 1]);
  assert.equal(result.order.length, n);
  assert.deepEqual(result.affected, result.order.slice().reverse());
  assert.deepEqual(result.cycles, []);
});

// Use positive-length reachability so a singleton is cyclic only if a
// non-empty path returns to it. No reverse adjacency or finish stack here.
function reference(deps, changes) {
  const ids = deps.map((_, id) => id);
  const reach = deps.map(children => ids.map(id => children.includes(id)));
  for (const k of ids) {
    for (const i of ids) {
      if (!reach[i][k]) continue;
      for (const j of ids) reach[i][j] ||= reach[k][j];
    }
  }
  const live = ids.filter(id => id === 0 || reach[0][id]);
  const order = new Set();
  function visit(id) {
    if (order.has(id)) return;
    order.add(id);
    deps[id].forEach(visit);
  }
  visit(0);
  const affected = live.filter(id => changes.some(c => c === id || reach[id][c]));
  const cycles = [];
  for (const id of live) {
    if (!reach[id][id]) continue;
    const group = live.filter(j => reach[id][j] && reach[j][id]);
    if (group[0] === id) cycles.push(group);
  }
  return {order: [...order], affected, cycles};
}

test('native graph agrees with recursive DFS and transitive closure on seeded multigraphs', t => {
  const numeric = (a, b) => a - b;
  for (let trial = 0; trial < 48; trial++) {
    let seed = (0x52415454 + Math.imul(trial, 0x9e3779b9)) >>> 0;
    const label = 'seed ' + seed;
    function pick(n) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 0x100000000) * n);
    }
    const n = 2 + pick(19);
    const deps = Array.from({length: n}, () => []);
    const rows = deps.map((_, id) => id + '\t');
    const count = [n, 2 * n, 4 * n, n * n][trial % 4];
    for (let i = 0; i < count; i++) {
      const src = pick(n);
      const dst = pick(n);
      deps[src].push(dst);
      rows.push(src + '\t' + dst);
    }
    const changes = Array.from({length: pick(6)}, () => pick(n));
    const actual = graph(t, rows.join('\n'), changes);
    const expected = reference(deps, changes);
    assert.deepEqual(actual.order, expected.order, label);
    assert.deepEqual(actual.affected.sort(numeric), expected.affected, label);
    const groups = actual.cycles.map(group => group.sort(numeric)).sort((a, b) => a[0] - b[0]);
    assert.deepEqual(groups, expected.cycles, label);
  }
});

test('invalidation seeds can exceed the process argument limit', () => {
  const input = '1 '.repeat(550000) + '\n0\t1\n1\t\n';
  const run = spawnSync(binary, ['graph-core','-'], {input,encoding:'utf8',timeout:15000});
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).affected, [1,0]);
});

test('graph rules keep the largest valid range and distinguish a singleton self-loop', t => {
  const result = graph(t, '0\t2\n2\t1\n1\t1\n0\t0\n');
  assert.deepEqual(result.order, [0, 2, 1]);
  assert.deepEqual(result.cycles, [[0], [1]]);
  for (const bad of ['0\t2', '2\t0', '0\t18446744073709551615', '18446744073709551615\t0']) {
    graph(t, bad, [], 2);
  }
});
