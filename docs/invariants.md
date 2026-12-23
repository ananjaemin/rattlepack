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
backend and links with `--unproved`. The source proofs below do not cover machine code.
The graph tests start after parsing and resolution. They
cannot establish that a source graph includes every dependency a particular
Babel configuration or runtime will introduce.

## Rattle proofs for traversal and incremental assembly

Run `npm run prove:graph` after setup on Apple Silicon. The first run
downloads the matching [Rattle port source](https://github.com/punnerud/rattle/tree/07a12b43d647f6d9bffb1625e9fc3f532fa7367e)
and checks the archive digest. A trusted checkout of that revision can
supply its `rattle/` directory via `RATTLE_SOURCE`. The driver caches
checked logic under `.darwin/proof-cache` by default.

The checker reads [the production module](../src/graph_rules.rt) as a
standalone crate. Its [AnTT proofs](../verification/proofs/Lib.antt)
discharge these obligations for all representable inputs.

- `extend(count, id, limit)` returns zero for an invalid ID. Otherwise
  it returns the least size covering the ID and preserving the old range,
  namely `max(count, id + 1)`. If the original count fits the limit, so
  does the result. The addition cannot overflow.
- `cyclic(size, self_loop)` returns true exactly when the size exceeds
  one or the self-loop flag is true. The graph caller supplies a nonempty
  strongly connected component and checks the flag only for singletons.
- `claim(available)` returns the prior eligibility flag and clears it.
  Both forward discovery and reverse invalidation mark before enqueueing.
- `advance(start, width, limit)` requires a starting offset within the limit.
  It returns the exact sum when it fits, or zero if it exceeds the limit.
  Both arithmetic operations are overflow-safe. The production graph
  cursors and resized watch edit planner use this function.
- `same_answers` accepts a changed path only if every question that the resolver
  asked about it has [the same answer](reuse-proof.md). The cache check uses it.

These functions are total under their contracts. The driver runs interface,
contracts, theorem and typing with `--prove-only`. Inspect `.darwin/graph-proof/graph_rules.theorem`
and `.darwin/graph-proof/graph_rules.typing` after a successful run.
`npm run prove:wrong` breaks these files on purpose, one change at a time,
and fails if the checker accepts one of the broken copies.

## Rattle proof for the linker

`linked` in [linker.rt](../src/linker.rt) decides whether a bundle is complete.
It takes the module IDs and the references, both sorted. Its
[proofs](../verification/linker/proofs/Lib.antt) use loop invariants from
[Invariants.antt](../verification/linker/proofs/Invariants.antt).

- If it accepts, the IDs are strictly ascending, so none occurs twice, and
  every reference is one of the IDs. This holds for any two lists, also if the
  caller did not sort them.
- If the lists are sorted and nothing is missing or repeated, it accepts.

The caller reads the IDs from JavaScript and sorts them. That part has tests only.
The proof uses the contracts of Rattle's core library, for example that `len`
returns the length of a slice. `PROVE_LIBRARY=1 npm run prove:graph` also checks
the proofs of that library again, which takes about 9 GB of memory.

[What is proved, and what is not](proofs.md) lists every assumption.

The same theorem step checks the [reachability and reverse invalidation
proof](reach-proof.md) for valid, drained traversal traces and the
[incremental assembly proof](incremental-proof.md) for a fixed layout.
These are algorithm models. The checker does not establish the full
stack and queue implementations, the JavaScript caller, SCC discovery,
or ARM64 code generation. The executable still builds with `--unproved`.

## Watch optimizations

- [Exact filenames and package-local resolution](optimization-proof.md)
- [Reusing the last build](reuse-proof.md)
- [Shared resolutions, ordered batches and indexed slots](stream-proof.md)
