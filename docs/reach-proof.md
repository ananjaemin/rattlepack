# Reachability and invalidation

Run `npm run prove:graph` in a configured checkout. The checker reads
[Reach.antt](../verification/proofs/Reach.antt) as part of the graph rules
proof. Its two public theorems quantify over arbitrary directed graphs
with natural-number vertex IDs. Parallel edges and cycles are allowed.
The model records membership, so parallel edges need no multiplicity.

## Traversal

`Path edge roots x` is an inductive witness of a finite path from a root
to `x`, including the zero-edge path. The trace `Run` starts with the
roots marked. A discovery marks a previously unseen child of a seen
vertex. Finishing a vertex requires it and all of its immediate neighbors
to be marked. An edge to an already marked child needs no discovery.
`Valid` checks these local conditions for every prefix. `Drained` says
that every marked vertex has finished.

For any valid, drained trace, `traversal` gives both implications between
membership in the final seen set and existence of a path. Induction over
events constructs a path for every marked vertex and proves that roots
stay marked and finished vertices retain all their neighbors. Induction
over paths then shows that every reachable vertex is marked. Neither
argument depends on DFS versus queue order.

## Invalidation

`invalidation` instantiates traversal with the live changed vertices as
seeds. A reversed step goes from dependency to importer only if the
importer is live. The theorem characterizes membership in that traversal
as **both** entry reachability and an original-direction path from the
vertex to a change. A changed vertex counts as its own dependency here.
For the converse, extending an entry path along the import path proves
that every intermediate vertex is live. This justifies filtering at
every reverse step, even when unreachable modules import live modules.

## Scope

In [graph.rt](../src/graph.rt), the intended events correspond to marking
a child and completing its adjacency scan in `traverse` or `reverse_walk`.
The proof assumes valid, drained runs. It does not establish that the
concrete stack, queue, parser or adjacency arrays always provide them.
It makes no claim about traversal order, SCC decomposition, termination
of the concrete loops or JavaScript cache behavior. The executable
[differential tests](../test/graph-core.test.cjs) separately check the
native implementation against transitive closure and recursive DFS.

As a negative control in a disposable copy, reversing `edge u v` to
`edge v u` in the discovery rule of `Valid` invalidates `sound`.
The checker then cannot construct a forward step from the supplied edge.
