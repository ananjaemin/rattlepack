# Dependency graph benchmark

Build Rattlepack first. Run `node bench/graph.cjs /absolute/path/to/app` from
the checkout with an installed, trusted React Native app containing index.js.
For the reference fixture, use the installation steps in template.sh with
@react-native-community/template 0.89.1 and point this command at package/template.
The benchmark loads the app's Metro and Babel configuration.

Three pairs build the iOS graph with one and four workers. The first worker
count alternates between pairs. Each timer surrounds one buildGraph call,
excluding output comparisons. All runs share a Node process and OS file cache.
The first timed call can include initialisation overhead. The reported speedup
is the ratio of medians. A mismatch in module paths or the multiset of directed
dependencies (including request, mode and async flag) fails the run. Traversal
order, cycle order and numeric IDs are ignored.

Metro.runBuild runs once separately, with four workers, Watchman and persistent
transform caches disabled, a temporary file map, dev mode off and no minification.
The serializer hook observes the entry graph. Metro also transforms modules,
injects runtime dependencies and serializes a bundle. Its time is contextual
and must not be used as a graph speedup denominator.

Overlap counts compare exact paths for JS, JSX, TS, TSX and JSON modules
(including CJS and ESM variants), plus distinct directed endpoint pairs within
those sets. Injected helpers, transformed imports and conditional code can
produce differences. Full graph counts include all dependency records.
Only aggregate metrics are printed to JSON.

Three additional builds of unchanged sources use createGraphBuilder after one
untimed priming pass. Each result is compared to the same reference graph.
The timer includes content checks, fresh resolution and native graph analysis.
The [recorded run](graph.json) parsed 597 source files once and reused all
597 in each repeated build. The 605 modules include JSON and asset leaves.

The 1-worker and 4-worker medians were 1355.566 and 681.937 ms. Rebuilds took
511.129 ms. Inspection of the Metro comparison found 24 Babel runtime helpers
among its 27 exclusive source paths. The 94 Rattlepack-only source paths
included React development builds, LogBox and Android-specific components.
