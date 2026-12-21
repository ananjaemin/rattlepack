# React Native production JS benchmark

Run after setup and build against an installed, trusted RN 0.89.1 community
template. Use an absolute app path. Each command writes JSON to stdout.

```sh
node bench/bundle.cjs "$APP"
ONESHOT=1 node bench/bundle.cjs "$APP"
EQUAL_CACHE=1 MAPS=1 node bench/bundle.cjs "$APP"
```

Apple M1 Max, Node 24.22.1, Metro 0.88.2, four workers. Results below are
medians in milliseconds. Each platform uses four pairs after priming both
paths, alternating which runs first. Small differences can reflect noise.

| Configuration | iOS Metro | iOS Rattlepack | Android Metro | Android Rattlepack |
|---|---:|---:|---:|---:|
| [Repeated JS builds](bundle.json) | 352.17 | 302.63 | 340.98 | 298.90 |
| [Fresh builder per call](bundle-oneshot.json) | 364.80 | 391.33 | 389.42 | 385.77 |
| [Same memory cache policy and maps](bundle-equal.json) | 333.48 | 355.46 | 340.58 | 348.38 |

The repeated case compares the app's default warmed Metro stores with a
Rattlepack builder that also retains up to 2,048 transform results in memory.
Fresh builders use the warmed filesystem stores alone. When only JS is
requested, Rattlepack skips Metro's fallback map computation. The equal-cache
case gives each side its own identical memory store and requests real source
maps on both sides. Metro won on both platforms under those conditions.
The repeated-build gains cannot be attributed solely to the native linker.

The timer includes configuration, graph generation, transforms and minified
JS generation, including native process launch for Rattlepack. It excludes
Node startup, asset copying, output writes, equality checks and Hermes
compilation. Every replay must match the reference JS byte for byte. The maps
case also compares every map. Hermes compiles the initial output separately.
These runs exercise unchanged builds on the template. Measure real app edits
and memory pressure before adopting the tool in a large workspace.
