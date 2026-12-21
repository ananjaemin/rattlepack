# Synthetic graph scale checks

After building the Darwin CLI, run `node bench/scale.cjs` from the checkout.
The command creates a private temporary directory, writes the fixtures locally,
and removes them when finished. It emits aggregate JSON only after every
assertion passes. The [recorded run](scale.json) used Node 24.22.1 and an M1 Max.

## Depth and invalidation

A synthetic chain contains 100,000 nodes and 99,999 directed edges. Each of
three runs launches a new native graph-core process with the last node marked
changed. The timer includes reading the TSV, traversal, invalidation, cycle
detection, JSON output and decoding. Input generation and assertions are
outside the timer. The benchmark checks every discovery and affected ID
against ascending and descending order respectively, and checks for zero
cycles. The median was 466.554 ms. This test uses integer edges without parsing
100,000 source files.

## Workspace fan-out

One entry imports 20 scoped packages through directory symlinks. Each package
uses a react-native conditional export, and its entry imports 99 small JS
files. The session uses three parser workers, iOS resolution, automatic file
polling and in-process delta application. The initial graph of 2,001 modules
took 547.764 ms. Across 20 unchanged requests, nearest-rank p50 was 5.586 ms
and p95 was 8.227 ms.

Each update below edits five leaves per package, then passes all 100 paths
in a single request. The two structural updates add and remove imports back
to each package entry, creating and breaking 20 cyclic components. The second
content edit runs while the cycles are present.

| Update | Incremental and merge (ms) | Fresh graph (ms) |
|---|---:|---:|
| Content | 21.105 | 501.377 |
| Add cycles | 86.449 | 1248.474 |
| Content | 16.521 | 517.239 |
| Remove cycles | 59.070 | 511.658 |

All four updates reparsed 100 files and affected 121 modules. Each merged
result matched a fresh build of the same revision, including the ordered
modules, dependency records, DFS order, affected IDs and cycles. Both timers
exclude edits and comparisons. The fresh build runs second and shares the OS
file cache. These single observations exercise correctness under batched edits.
They exclude socket transport, transforms and bundle generation. For a real
React Native app and full daemon round trips, see the
[incremental benchmark](incremental.md).
