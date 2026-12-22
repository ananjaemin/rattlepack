# Production JS watch benchmarks

[Minimal iOS app comparison with Metro and Re.Pack](compare/README.md) · [Raw watch samples](compare/compare.json)

## Rocket.Chat

Rocket.Chat.ReactNative at 69a5449809c7211b8b4aca1c471413484a28454e,
React Native 0.88.2, Metro 0.87.2, Node 24.22.1, Apple M1 Max, three
workers. These observations are from a shared host under variable load.
Both tools wrote the full production bundle. Timing starts after change
detection and ends at atomic file replacement. The JSON also includes
elapsed times from the source write. Installation, initial builds, Hermes
compilation, asset copying, maps and device refresh are excluded.

![Five first-import measurements per platform and package](first-imports.png)

[Package samples](packages.json) are in milliseconds. Each run started
with an empty transform cache. After the initial bundle, three saves
added namespace imports in the order shown. Both graphs grew by 640,
304 and 356 modules. Each tool ran alone within a pair, alternating order
across rounds. One Android pair was rerun after a Metro watcher retry.
The first iOS run overlapped other proof and graph checks. The ratio
divides arithmetic means over 30 accepted saves per tool. OS caches
were uncontrolled. Reproduce the Rattlepack side with
`IMPORT_EDITS=packages bash bench/production.sh edit-speed`.

[Local edits](edits.json) use separate watch sessions. Each session
includes 20 content edits, ten add/remove pairs and 20 first local
imports. The first save counts. The median avoids overstating the effect
of Metro's first iOS edit, which took 3,990 ms.

| Median emit (ms) | iOS Rattlepack | iOS Metro | Android Rattlepack | Android Metro |
| --- | ---: | ---: | ---: | ---: |
| Content | 12.7 | 83.9 | 13.5 | 77.9 |
| Add import | 18.6 | 80.1 | 21.3 | 79.3 |
| Remove import | 15.9 | 62.8 | 16.2 | 58.6 |
| First local import | 38.4 | 91.2 | 44.6 | 88.0 |

The [proofs](../../docs/invariants.md) cover specific properties.
These timings do not measure the effect of proof checking.
