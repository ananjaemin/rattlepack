# React Native production JS rebuilds

A reproducible microbenchmark on one minimal iOS app. It measures the full
path from a source save to a minified bundle on disk, including the local
file watcher. It does not measure startup, HMR, Hermes, assets, source maps
or device refresh. This is a project benchmark, not an official RN suite.

## Ten runs per bundler

![Production watch rebuilds on iOS](compare.png)

[All samples](compare.json) · [Edit sequence](edits.cjs) · [Chart source](chart.cjs)

On the same M1 Max, each round runs the three bundlers sequentially in a
predefined varying order. Each process builds the minimal app once, then
performs five entry edits and three import changes, waiting 200 ms before
each save. First import adds the full lodash-es namespace to an already
running watch session. Remove and re-add operate in the same session.
The code-edit statistic is the median of ten per-process medians. Other
rows show the median of ten individual saves. All runs count equally.

The setup below applies with the current Rattlepack build and no historical
checkout. Watcher delivery and bundler scheduling are part of these times.
Metro gets a bundle request after its watcher event. Re.Pack uses its default
concurrency. All tools check the edit marker and package presence after timing.
Rattlepack also checks repeated output hashes and four uncached builds in a
mock RN environment. Different transforms and minimizers can produce different
output sizes. Results apply to this workload and configuration.

From the repository root with Watchman, the Rattle toolchain and dependencies
installed, run the following. Chart rendering uses @resvg/resvg-js 2.6.2
and the macOS Helvetica Neue font.

```sh
npm run build
bash bench/watch/compare/measure.sh compare > bench/watch/compare/compare.json
node bench/watch/compare/chart.cjs bench/watch/compare/compare.json bench/watch/compare/compare.png
node bench/watch/compare/readme-chart.cjs # docs/benchmark.svg
```

## Earlier first import with single-pass vendor transforms

![Time from save to bundle on disk for the first lodash-es import](streaming.png)

[All 20 samples and hashes](streaming.json). Each version ran in ten fresh
watch processes on the same M1 Max with three workers. The baseline combines
the two earlier sets below. The versions ran in separate sessions. After
the initial build and five content edits, adding lodash-es for the first
time transformed 641 files in every run. The median fell from 255.65 to
91.19 ms. The new mean was 90.89 ms, with eight runs at or below 100 ms
and a range of 71.43–118.45 ms. No samples were trimmed.

The resolver overlaps package-local discovery with worker batches.
For eligible vendor modules, SWC still mangles and minifies but skips
the compression pass. Simple default re-exports use indexed getters.
The resulting JS grew from 956,121 to 964,809 bytes (+0.91%).
Hashes must agree for each edit across runs of the same version.
The current watch output is also compared with uncached builds for
four edits, with app registration and package behavior checked in a VM.

After building, run `bash bench/watch/compare/measure.sh first-import`
to collect ten current runs against the saved baseline.

## Earlier first import after streaming resolution

![First import of lodash-es](first-import.png)

[Five new runs and the previous local baseline](first-import.json).
The new median was 257.68 ms, down from 766.18 ms. The mean was
276.43 ms and four of five runs finished within 300 ms. These are separate
measurement sessions on the same host. A [second set of five](first-import-repeat.json)
using the reproduction script had a median of 253.46 ms. Across both sets
the median was 255.65 ms, with nine of ten runs within 300 ms. The first import transformed 641
files each time. All 40 output hashes per set matched the previous session.

The native Rattle resolver starts with the watch pool and shares its directory
snapshot across discovery layers for one edit. It checks exact filenames
before probing suffixes. Workers start transforming groups of five as paths
arrive. Project Babel plugins retain their existing input tracking and
scheduling. The fast path for SWC default exports accepts only a fixed
declaration prefix and falls back to the AST visitor for other forms.
See the current [proof scope](../../../docs/invariants.md).

## Earlier cross-bundler measurements

![Median time to rebuild the iOS app](watch.png)

[All samples and SHA-256 checks](results.json) · [Edit sequence](edits.cjs)

### Setup

- M1 Max, Node 24.22.1, React Native 0.88.2 and React 19.3.0.
- Rattlepack local source vs. commit `208ce18`, with the same native
  Rattle executable and three workers. Both use production watch mode
  with the native resolver, normal minification and no custom transforms.
- Metro 0.87.2, three workers, the stock RN config with Watchman enabled.
  A new production bundle request follows each matching watcher event.
  The response is written to a temporary file and renamed into place.
- Re.Pack 5.5.1 with Rspack 2.3.7, the Re.Pack production bundle
  minimizer and default concurrency. Package exports are enabled for RN.
  Timing ends at the Rspack watch callback after the bundle is written.

### Method

Each run starts a fresh process, builds the app once and excludes that
initial build. The harness waits 200 ms between saves, performs five
entry edits, then imports the full lodash-es 4.17.21 namespace, removes it
and reintroduces it. Every save has a unique marker. The harness checks
each marker and whether the namespace is present. It also compares all
40 Rattlepack outputs with the baseline by SHA-256. These checks are
outside the timer. Output bytes need not match across different bundlers.
After timing, the [VM check](verify.cjs) compares the final code edit and
all three import edits with uncached builds. It verifies RN registration
and calls lodash's sum function when present, using a mocked native bridge.

The chart shows five run values and their median per case. The code-edit
value for each run is itself the median of five saves. No outliers are
trimmed. OS caches, background load and watcher delivery can vary. Each
engine ran alone. The first three Metro trials used an earlier harness
with Watchman disabled. After a watcher startup warning, we discarded
that whole configuration and ran three replacement trials with the
default watcher, followed by the remaining two rounds in rotating order.
A fourth-round Rattlepack attempt saw a stale marker after the Metro
trials. We rejected that incomplete attempt, detached the fixture's Watchman
watch and repeated the round. The reproduction script uses Metro's default
watcher throughout and removes its watch after each Metro run.

### Reproduce the earlier five-round protocol

From the repository root on Apple Silicon with Watchman installed,
after toolchain setup and installation of the root dependencies, run

```sh
npm run build
bash bench/watch/compare/measure.sh > /tmp/watch-results.json
```

The script requires the baseline Git commit locally. The results include
all recorded times in milliseconds. Rattlepack's CLI reports completion
over stdout. Metro and Re.Pack use in-process completion callbacks.
