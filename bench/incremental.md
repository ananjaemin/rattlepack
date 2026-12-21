# Incremental graph benchmark

Build the native binary with `npm run build` and use a disposable installation
of the React Native 0.89.1 community template, matching the fixture prepared
in template.sh. The benchmark temporarily edits App.tsx and adds an isolated
JS file. Keep all other writers out of the fixture. The script restores the
original bytes, removes the added module, stops its private daemon and removes
its socket directory on completion or error.

```sh
node bench/incremental.cjs /absolute/path/to/package/template > bench/incremental.json
```

One daemon serves all iOS requests with four workers. The cold measurement
covers the first build after socket startup. Every daemon time includes opening
a new Unix socket connection and receiving and decoding the full graph. Each
baseline time covers the previous in-process createGraphBuilder implementation
after priming. File writes, priming and correctness comparisons are outside
the timed intervals. Reported speedups use the ratio of baseline to daemon
median elapsed milliseconds in each group. The OS file cache is shared.

* Five unchanged requests send no changed paths.
* Five content-only edits append successive revision comments to App.tsx.
* Three dependency edits add, remove, then re-add one import in App.tsx.
  The imported file exists before the initial graph and stays on disk.

Each group alternates which implementation runs first. Changed requests pass
the absolute path of App.tsx explicitly. Each changed graph is compared against
an independent full build of the same revision, and every unchanged request
against the original full build. Modules and their dependency records, traversal
order, reverse impact and cycle groups must all match. The dependency edit
also checks reachability of the imported file. This benchmark measures source
graph updates, with no transform, bundle serialization or file-watcher latency.

[Automatic polling](incremental.json) and [explicit changes](incremental-explicit.json)
were measured separately. Set EXPLICIT=1 to run the latter. Both validate all
results against fresh builds. Their baseline timings also varied, so compare
each daemon only with its own paired baseline.

| Automatic mode | Trials | Previous builder median | Daemon median |
|---|---:|---:|---:|
| No edits | 5 | 339.016 ms | 14.817 ms |
| App.tsx comment edit | 5 | 310.673 ms | 19.512 ms |
| Import added or removed | 3 | 356.991 ms | 67.899 ms |

The first automatic build took 1003.632 ms. Comment edits reparsed one source
and affected two modules. Adding an import also parsed the new dependency.
These measurements cover the Rattlepack source graph, not a Metro bundle.

## Revision deltas

```sh
EXPLICIT=1 DELTA=1 node bench/incremental.cjs /absolute/path/to/package/template
```

The [delta run](delta.json) uses the same 605-node iOS fixture and includes
socket I/O, decoding and applying the delta. The client supplies every changed
path, skipping metadata polling. A missing edit can leave the graph stale.
Median times were 0.897 ms unchanged (five trials), 3.438 ms for an App.tsx
comment edit (five) and 32.026 ms for import changes (three). These measure
source graph updates only. The baseline is Rattlepack's earlier graph builder.
