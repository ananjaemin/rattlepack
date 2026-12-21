# Initial bundle generation in 0.3.0

Run `node bench/startup.cjs "$APP"` after setup with the installed React Native
0.89.1 community template. See [raw samples](startup.json) and the
[median table](https://github.com/ananjaemin/rattlepack/blob/010eaeb7da6e399a334b4b4f0d2511e98966a378/README.md#performance). This run used Node 24.22.1,
Metro 0.88.2 and four workers on a shared Apple M1 Max.

Each of three pairs per platform and mode alternates tool order. Each tool
gets a new cache directory per pair, then runs twice in separate processes.
The first run starts with empty transform and file map caches. The second
reuses them without changing the app. OS caches remain uncontrolled.
Metro uses its file store and Node crawler with Watchman disabled.
Rattlepack uses the native resolver and linker, SWC and a validated disk
snapshot. The native executable is built in advance.

Timing starts before spawning Node and ends after exit. It includes loading
the bundler, generating JS and asset metadata in memory, validating template
markers and returning statistics. No source maps, output file writes, asset
copies, Hermes compilation, HTTP delivery or device rendering are timed.
Production enables minification. These are different runtimes and module
graphs. Production JS grew from 812,229 to 1,145,523 bytes on iOS and from
815,633 to 1,151,369 bytes on Android. Bundle size and device startup
need separate evaluation. Three samples on one template cannot establish a
speed guarantee. [Earlier HMR and transform results](hot.md) used the
Metro-backed graph in the 0.2 series and are historical.
