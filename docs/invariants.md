# Native graph invariants

[The Rattle graph core](../src/graph.rt) reads a directed multigraph with
dense integer IDs from zero. Each edge points from an importer to a dependency.
ID zero is the entry. Repeated edges and isolated nodes are legal. A line
containing an ID followed by a tab declares the node without adding an edge.

## Properties under test

- **Discovery.** `order` visits every entry-reachable node exactly once, starting
  at zero. It follows depth-first preorder and the input order of each node's
  outgoing edges. This order can differ from the order in which workers finish.
- **Invalidation.** `affected` contains each reachable node with a path to a
  changed node, including a path of length zero. Repeated change IDs do not
  duplicate results. Unreachable nodes remain excluded even if they import a
  changed node.
- **Cycles.** `cycles` contains the reachable strongly connected components
  of size two or greater and singletons with self-loops. A component groups
  mutually reachable nodes and can contain several distinct cycles.

## Reproduce

After toolchain setup, run the following from the repository root.

```sh
npm run build
node --test test/graph-core.test.cjs
```

[The differential test](../test/graph-core.test.cjs) runs the compiled binary
on 48 deterministic directed multigraphs with 2–20 vertices and varying edge
densities. Each failure includes its seed. A recursive JavaScript DFS checks
the precise visit order. An independent Boolean transitive closure checks the
affected set and component membership without using the Rattle implementation's
reverse traversal. Sorting preserves duplicates so extra visits fail the test.
Fixed examples additionally check output ordering, malformed inputs, duplicate
imports and changes, and a 12,000-node chain.

## Scope

These are finite executable checks. The Darwin driver uses the baseline ARM64
backend and links with `--unproved`. No Rattle proof or machine-code correctness
guarantee is claimed. The graph tests start after parsing and resolution. They
cannot establish that a source graph includes every dependency a particular
Babel configuration or runtime will introduce.
