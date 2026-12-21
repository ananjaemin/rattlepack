# App transforms and live updates

The recorded samples are from the Metro-backed 0.2 series. For standalone builds see [startup](startup.md).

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

## 0.2.1 median milliseconds

| Work | Metro | Rattlepack | Ratio |
|---|---:|---:|---:|
| App.tsx development transform | 5.836 | 0.877 | 6.65× |
| App.tsx minified transform | 8.378 | 0.978 | 8.57× |
| iOS file write to HMR message | 296.789 | 4.516 | 65.72× |
| Android file write to HMR message | 286.592 | 5.545 | 51.68× |
| iOS production JS | 616.22 | 592.25 | 1.04× |
| Android production JS | 579.49 | 577.30 | 1.00× |
| iOS production JS and map | 569.59 | 521.43 | 1.09× |
| Android production JS and map | 389.22 | 370.03 | 1.05× |

The 200,000× stretch goal remains unmet. The ratios compare medians within
each row and do not compound across stages.

### Transform worker

[Raw transform pairs](transform.json) use an in-process worker with a different
literal value on every iteration. Two warmups precede 20 alternating pairs per
mode. Both workers produce code and mappings and retain the three direct
library imports. The benchmark excludes watchers, module resolution and IPC.

The [previous engine](transform-before.json) measured 3.389 ms in development
and 3.631 ms with minification on the same machine and fixture. The SWC and
Oxc implementation measured 0.877 and 0.978 ms. These are separate runs.
They use the same 20-pair harness, with a Metro control in each run.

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

The [first attempt](hot-fallback.json) had a 60-second Watchman crawl
timeout on iOS in a macOS temporary directory. Metro retried with a Node
crawler. The table uses a second run with a separate workspace fixture
and a successful Watchman crawl. Watcher policies and load on this shared
Mac influence these ratios. The worker test better isolates transform cost.

**Initial bundle delivery was slower for Rattlepack** in the second run.
The first iOS GET took 4,527 ms vs 2,108 ms for Metro. Android took 4,461 ms
vs 925 ms. Both are single observations with different cache histories.
Do not apply the HMR speedup to app startup.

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

Android JS was effectively tied (less than 1% difference).
Small differences change between runs. An [earlier 0.2.0 four-pair run](engine-maps-pilot.json)
measured Android map builds at 416.32 ms for Rattlepack vs 400.90 ms for
Metro. Benchmark your app, including cold installs and structural edits,
before deciding whether to switch.
