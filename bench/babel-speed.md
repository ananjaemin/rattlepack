# Rocket.Chat production JS build times

[Raw samples](babel-speed.json) · [Cache behavior](../docs/babel-cache.md) · [App revision](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e)

| Platform | Cache | Metro (ms) | Rattlepack (ms) | Metro time / Rattlepack time |
| --- | --- | ---: | ---: | ---: |
| iOS | Empty | 209,024.98 | 29,092.81 | 7.2× |
| Android | Empty | 85,648.50 | 28,536.84 | 3.0× |
| iOS | Unchanged | 9,816.16 | 229.78 | 42.7× |
| Android | Unchanged | 7,893.89 | 217.91 | 36.2× |

Apple M1 Max, Node 24.22.1, RN 0.88.2, Metro 0.87.2, three workers per tool.
Each tool and platform started with empty bundler caches and generated
Worklets cleared. Each empty result is one observation. The host was shared,
particularly during the first Metro run. OS caches were uncontrolled and
Metro ran first. Treat cold times as illustrative.

Unchanged times are medians of three fresh Node processes. Metro reused
its file and transform caches. Rattlepack validated its snapshot and reused
the entire output with zero transforms across 5,922 iOS and 5,924 Android
modules. Every repeat matched its own initial JS byte for byte. Both tools
reported 46 assets. A VM smoke test checked startup registration and Worklets
outside the timed interval. This does not establish full UI parity.

The timer includes process startup, minified production JS generation with
asset metadata, JS and statistics writes, and process exit. It excludes source
maps, asset copying, Hermes compilation and device startup. Unchanged builds
do not measure source edits or HMR.

Run `bash bench/production.sh babel-speed` from a configured checkout.

In a separate Android check, appending a global assignment to
`app/register.ts` changed the bundle and transformed one module in 4,695 ms.
Restoring the file transformed one module in 4,674 ms and restored the original
bytes. Both builds still rediscovered the graph. These single observations
are outside the timed comparison above.
