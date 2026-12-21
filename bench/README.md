# React Native resolver replay

Run from the workspace root after Rattle Darwin setup, npm ci and npm run build.
The script downloads the official React Native community template 0.89.1, installs
its dependencies in a temporary directory, prints JSON to stdout and removes the
fixture. Transitive versions can change on a fresh npm install.

```sh
./bench/template.sh
```

For an installed, trusted RN app using the default Metro resolver, run
`node bench/resolve.cjs /absolute/path/to/app`. This loads the app's Metro
and Babel configuration and executes its build tooling. Set DEBUG_BENCH=1
to print differing specifiers locally. The saved results omit paths.

To replay a pre-FileMap executable alongside the current build, set
`RATTLEPACK_BASELINE` to its absolute path. Use `SKIP_CLI=1` to omit only
the process-per-request replay. Both binaries use the same captured graph.

```sh
RATTLEPACK_BASELINE=/absolute/path/to/old-binary SKIP_CLI=1 ./bench/template.sh
```

## Method

* Build index.js using Metro.runBuild for iOS, dev and minification off, one
  worker, package exports on. Record successful non-absolute source requests
  at the resolver hook, deduplicated by origin, specifier, platform and
  import/require mode. Metro may cache requests before this hook.
* Sort those keys and confirm every result against metro-resolver in the
  captured Metro contexts. Count ordinary package requests whose resolved file
  belongs to a package declaring exports separately from metro: scheme requests.
  This count does not guarantee every target required an exports mapping.
* Replay the same graph three times per method. Also replay 120 evenly spaced
  sorted rows for CLI comparisons. Ordering is fixed within a run. Graph cache
  behavior can change the origins and sample between builds.
* The ms values are wall-clock milliseconds per entire replay. Metro uses an already
  warmed in-process file map. Batch starts one native process per replay,
  including reading a prewritten TSV and returning paths. CLI starts a process
  per request. Both use the filesystem. None of the timing windows include the
  bundle build, dependency installation, graph capture or correctness checks.
  This measures resolver integration cost, not end-to-end bundle speed.
* Missing means no path. Wrong means a different path. The two mismatch
  categories are subsets of these errors. Compare paths exactly.

## FileMap profile

For both the full graph and the sample, each of the three `times.profile`
entries comes from a fresh `batch FILE --profile` process. That process runs
the same rows twice plus a result-cache pass on the new binary. Both printed output sequences must match Metro exactly.
The harness rejects any directory scans on the second pass.

* `cold_us` measures the first resolver pass with an empty in-process index.
  It includes `index_us`, the time spent enumerating and indexing directories.
  The host filesystem cache may already be warm.
* `warm_us` measures the second pass with the existing index.
* `scans` counts initial directory scans. `warm_scans` counts additional scans.
* These intervals are microseconds measured inside Rattlepack. They exclude
  process startup, TSV parsing and output writing. For end-to-end batch cost
  compare `times.batch` and `times.baseline`, which include those steps.

## Pre-FileMap run

See results.json for all three passes on an Apple M1 Max using Node v24.22.1,
RN 0.89.1 and Metro 0.88.2. All paths matched on each pass. Among 104 non-scheme
requests landing in packages declaring exports, 14 yielded a different path
or a resolution error when Metro was replayed with exports disabled. This
untimed control is recorded as changedWithoutExports.

| Median milliseconds | Metro in process | Native batch | Native CLI |
|---|---:|---:|---:|
| All 1,459 requests | 27.066 | 960.865 | Not measured |
| 120 requests | 1.774 | 106.288 | 1,595.228 |

A second clean install via `./bench/template.sh` produced recheck.json.
All 1,459 requests matched again on three passes. Median times were
35.359 ms for Metro and 1,093.401 ms for batch.

## FileMap results

[Same-graph measurements](filemap.json) on the RN 0.89.1 template, iOS, M1 Max.
All paths matched in three runs. Median wall time for 1,459 requests fell
from 841.509 ms with the saved pre-change binary to 301.632 ms with FileMap.
The separate internal profile measured 265.503 ms cold (including 22.522 ms
of directory indexing) and 141.049 ms warm. The first pass scanned 191
directories and the second scanned zero. Warm Metro took 17.837 ms.

## Resolver optimization

[Same-graph comparison](optimized.json) uses the previous FileMap binary via
RATTLEPACK_BASELINE with PROFILE_BASELINE=1 and SKIP_CLI=1. The iOS template
build yielded 1,459 distinct rows. An exploratory split of the original warm
workload gave 35.4 ms for 942 relative requests, 82.6 ms for 355 metro: requests
and 16.3 ms for 162 other package requests. These separately timed subsets
help locate hotspots and do not sum to the full replay time.

The new profile also checks a third replay using complete result keys.
The reported warm_us bypasses this result cache but reuses normalized paths,
module search roots, conditional exports targets and ordered filename candidates.
The cached_us pass performs full-row lookups and clones the results, with
cache_hits counting both resolved paths and cached misses. The CLI verifies
both passes against its first output. The harness checks both printed lists
against Metro. The cache lifetime is one batch and memory grows with distinct
requests, package entries and candidate paths.

| Median over three trials, ms | Previous | Optimized |
|---|---:|---:|
| Process and batch I/O included | 296.859 | 225.163 |
| Initial resolver pass | 265.050 | 209.632 |
| Warm resolver pass | 135.147 | 28.252 |
| All result keys cached | — | 2.450 |

Warm Metro took 17.721 ms. The optimized warm trials took 28.252, 30.696 and
27.891 ms. The 30 ms target applies to the median, not a worst-case guarantee.

## Paired warm comparison

Set `PAIRED=1` to add ten full-graph trials under `graph.times.paired`.
Each trial shuffles the sorted rows with its recorded seed. Both resolvers
receive the same order. Metro goes first on odd-numbered trials, Rattlepack
on even-numbered ones. The three ordinary batch measurements stay enabled.
If `RATTLEPACK_BASELINE` is set, the old binary must support FileMap profiling.
Its three full-graph profiles are recorded in `graph.times.previousProfile`.

Compare `metroInProcess.ms` with `profile.warm_us / 1000` in each trial.
The paired Metro timer uses prepared contexts and excludes the harness's
per-row context copy. The native timer excludes TSV parsing and bypasses
the final result cache. Each native trial starts a fresh process, warms its
indexes and replays the shuffled requests internally. Metro retains the app's
in-process file map. Paths are checked after timing. A mismatch or a native
warm directory scan fails the benchmark. The all-hit `cached_us` is separate.

```sh
PAIRED=1 SKIP_CLI=1 ./bench/template.sh
```

[Recorded paired trials](paired.json) on the RN 0.89.1 iOS template on M1 Max
matched 1,459 source paths on every trial. Median warm time was 11.404 ms
for Rattlepack and 19.7705 ms for Metro. Rattlepack took less time in 10/10
trials. The new resolver shares ordered probes by directory, specifier and
import mode. Each warm lookup still checks FileMap candidates for the requested
platform. Neither resolver rebuilt its filesystem index during these timers.
The separate three-run wall-clock batch comparison was 217.520 ms versus
235.059 ms for the prior Rattlepack. No whole-bundle speedup was measured.
