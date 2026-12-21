# App transforms and live updates

Measurements use an Apple M1 Max, Node 24.22.1, React Native 0.89.1 and
Metro 0.88.2. Use an installed disposable RN community template matching
scripts/rn-smoke.sh. The HMR benchmark edits App.tsx and restores the original
bytes in a finally block. Keep other writers out of the fixture.

```sh
node bench/transform.cjs "$APP"
node bench/hot.cjs "$APP"
ENGINE=rattle EQUAL_CACHE=1 node bench/bundle.cjs "$APP"
ENGINE=rattle EQUAL_CACHE=1 MAPS=1 node bench/bundle.cjs "$APP"
```

## Median milliseconds

| Work | Metro | Rattlepack | Ratio |
|---|---:|---:|---:|
| App.tsx development transform | 6.018 | 3.330 | 1.81× |
| App.tsx minified transform | 8.719 | 4.149 | 2.10× |
| iOS file write to HMR message | 224.043 | 11.052 | 20.27× |
| Android file write to HMR message | 651.747 | 8.508 | 76.60× |
| iOS production JS | 340.44 | 287.70 | 1.18× |
| Android production JS | 321.06 | 305.90 | 1.05× |
| iOS production JS and map | 327.74 | 300.95 | 1.09× |
| Android production JS and map | 311.95 | 287.71 | 1.08× |

The 200,000× stretch goal remains unmet. The ratios compare medians within
each row and do not compound across stages.

### Transform worker

[Raw transform pairs](transform.json) use an in-process worker with a different
literal value on every iteration. Two warmups precede 20 alternating pairs per
mode. Both workers produce code and mappings and retain the three direct
library imports. The benchmark excludes watchers, module resolution and IPC.

### HMR

[Raw HMR samples](hot.json) include the synchronous file write, event delivery,
transforms, transport and decoding the WebSocket message containing the new
literal. Each server receives one warmup then ten edits. Metro runs first on
iOS and second on Android. Metro uses Watchman and its standard HMR endpoint.
Rattlepack uses its own local file watches, coalescing and update protocol.
Tests also require syntax error recovery, a new GET containing the latest
code, and a reload on dependency changes. The first GET is a single sample
with uncontrolled cache warmth. Rendering and applying updates on a device
are outside the timer.

Event latency varied considerably on this shared Mac. One Android Metro
sample took over 14 seconds. The [earlier run](hot-initial.json) before the
polling fallback measured 455.659 vs 9.453 ms on iOS and 234.683 vs 9.000 ms
on Android. These are local observations with different watcher policies.
The worker-only comparison better isolates transform cost.

### Production

[JS](engine.json) and [JS with maps](engine-maps.json) use ten alternating
pairs per platform, four workers and matching warmed transform store policies.
See [timing boundaries](bundle.md). Rattlepack caches its last validated link
and map for unchanged inputs. All 20 repeated map calls hit this cache.
The Metro arm uses its regular serializer. Both use the app's Metro graph.
The Rattlepack engine transformed two app files on each platform. It produced
different JavaScript from Metro. Each arm must reproduce its own output and
the candidate must compile with Hermes. For maps, the benchmark also checks
that App.tsx has mappings. This does not establish runtime equivalence.

Small differences change between runs. An [earlier four-pair run](engine-maps-pilot.json)
measured Android map builds at 416.32 ms for Rattlepack vs 400.90 ms for
Metro. Benchmark your app, including cold installs and structural edits,
before deciding whether to switch.
