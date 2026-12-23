# App transforms and HMR

Both commands use the standalone engine by default. The optional
`bundle --engine metro` adapter uses the app's Metro 0.87.x or 0.88.x installation.

```sh
./rattlepack start index.js --root "$APP" --port 8081 --workers 4
./rattlepack bundle index.js --engine rattle --root "$APP" --platform ios \
  --out "$OUT/main.jsbundle" --map "$OUT/main.jsbundle.map"
```

## Responsibilities

- [Engine](../transform/engine.cjs) reads static app dependencies, preserves
  import and require conditions, uses Oxc to read ESM metadata and SWC for
  syntax lowering, automatic
  JSX, environment flags and minification, then emits a CommonJS factory
  mapping literal requests to numeric dependency slots.
- [Workers](../standalone/worker.cjs) transform app and vendor code during
  graph discovery. SWC handles Flow with Flow's own parser and Babel's generator as
  fallback for component syntax. The [builder](../standalone/index.cjs)
  handles JSON, asset families, React Native polyfills, setup-env and indexed
  source maps. The [linker](../src/link.rt) checks module IDs and references.
- The [production compactor](../standalone/compact.cjs) rewrites literal
  imports to dependency slots, shares live export descriptors and composes
  source maps through SWC. Dynamic or shadowed require references retain the
  regular wrapper. Unminified release builds get the same rewrite with names and
  line numbers kept. The compact runtime is disabled for HMR. Release output
  targets ES2020 and uses shared SWC helpers. Validate older engines
  separately. See [measured sizes and timings](../bench/production.md).
- A disk snapshot stores transforms and the graph. A build compiles the files whose
  content changed, and resolves everything again only if [an answer can
  differ](reuse-proof.md). Set
  `RATTLEPACK_CACHE_DIR` to relocate the cache or `RATTLEPACK_VERIFY_CONTENT=1`
  to always resolve and hash sources. Treat cache contents as executable code.
- [Server](../hot/server.cjs) tracks separate snapshots per platform. The
  first GET returns a dev bundle. Edits with stable dependencies skip full
  graph building and linking. File contents are transformed as a batch.
  Failed batches keep the last successful revision and retry on the next edit.
  The next full GET links the updated sections.
- [Runtime](../hot/runtime.cjs) validates a batch before applying it through
  the [standalone module registry](../standalone/runtime.cjs) and React Refresh. Inverse edges let updates
  propagate to accepting parents. An edit that imports something new brings the
  modules that the app does not have yet. That rebuilds the graph first, so it
  takes longer than other edits. A module that the app stopped importing stays in
  its memory, so if it comes back with other code the app reloads. So do missing
  boundaries and edits to assets and other modules that are not app code. Files
  outside the bundle cause a rebuild, and only a different result reaches the app. A reconnect can replay one missed update (up to 1 MiB per route)
  if the client's revision exactly matches its base. Otherwise the client
  reloads. Error messages retain the previous valid patch.

## Operations and limits

Use trusted local projects. The
development runtime evaluates code received from its local WebSocket.
The HTTP and WebSocket listener binds only to 127.0.0.1 unless you pass
[`--lan`](#devices-on-the-network), and refuses pages of other sites. Stop the existing
packager first if it owns the port. The Android emulator reaches it at
10.0.2.2; a USB device needs `adb reverse`.
The injected client owns refresh for the session and disables the built-in
Metro HMR socket. Restart after changing dependencies.

Recursive watches cover the app and each additional folder, from `--watch-folder DIR` or
[`rattlepack.json`](config.md#watchfolders). Up to 256 local
source files also have direct watches and one-second metadata polling.
If the OS runs out of watch handles, recursive HMR watches switch to polling
known local dependencies, assets and their parent directories.
The event batch window is 2 ms. Edits under node_modules are ignored.

Use `bundle --engine metro` for custom Metro resolution. It does not change the
HMR server.
SWC registers components and emits React hook signatures in development.
State retention across edits depends on the boundary. The dev server makes no
source maps while building, only when an error or the debugger [needs one](#errors-in-the-app). Full bundles still support external
maps, including relative URLs to maps stored in a different directory.

The development server serves assets from the active platform bundle under
`/assets/`. Only the density-specific URLs and hashes in the current
asset manifest are accepted. The URL never becomes a filesystem path.
Custom public paths remain unsupported. For Xcode and Gradle see
[the React Native CLI guide](react-native-cli.md).

## Devices on the network

```sh
./rattlepack start index.js --root "$APP" --lan
```

`--lan` lets phones on the same Wi-Fi connect. The server prints its address.

- On Android, enter the address under "Change Bundle Location" in the dev menu. A phone on USB does not need the flag, `adb reverse` is enough.
- On iOS, React Native's build script writes the Mac's address into the development
  app. Build again when the address changes, and allow the app to use the local
  network when iOS asks. This was not checked on an iPhone.
- macOS may ask whether `node` accepts incoming connections.

There is no password. Anyone on the network can read the app's code, its assets and
its source maps, so do not use the flag on a network you do not trust. The debugger can
run code in the app, so it only opens on this Mac. The server also refuses requests
that name any other host, which is how a web page would try to reach it.

A Wi-Fi connection can end without either side noticing. The server sends a sign of
life every five seconds, and the app connects again after 15 seconds of silence.

## Errors in the app

- A build error is printed in the terminal and shown in the app with its file, line
  and code. The app keeps running the last build that worked, and the error goes
  away when the file is fixed.
- If the first build fails there is no app to keep running. React Native shows its
  native error screen, and needs a reload after the fix.
- Errors thrown by the app show the original file and line, in the first bundle and
  after edits. React Native asks for them through `/symbolicate`.

The [server](../hot/symbolicate.cjs) keeps the code it sent instead of making source
maps on every edit. When an error points into a file, it compiles that file again with
a map. If the file changed since the app loaded it, the error shows the file without
a line, because the line could be wrong. The last 500 updated modules are kept, and
the last four bundles of each platform. Reload a device that runs an older one.

Tapping a frame does not open the editor yet.

## Keys and React Native DevTools

In a terminal, `start` listens for single keys:

- `r` reloads the connected apps.
- `d` opens their dev menu.
- `j` opens React Native DevTools. With several apps connected it lists them, and
  the number picks one.

`--no-interactive` turns the keys off. "Open DevTools" in the dev menu works too.

The debugger is the one that the app's version of React Native brings. The Sources
panel shows the original files. Breakpoints stay on their line through edits, and
code in `node_modules` is on the ignore list.

The [server](../hot/devtools.cjs) makes a source map for the whole bundle when DevTools
asks for it, which takes a full build. A file that changed since the app loaded its
bundle is missing from that map. Its current code comes with the update that the app
received. Reload the app if a file is still missing.

## Babel and Worklets

```sh
./rattlepack start index.js --root "$APP" --babel
```

`--babel` follows the project's Babel configuration, for builds and for edits.
Reanimated and other apps with `react-native-worklets/plugin` need it.
React Native's React Refresh plugin is added to app code in development, as Metro
does, so do not add it to the configuration.

Pass `--worklets` as well when the plugin is set to `bundleMode: true`. Every
Worklets runtime then loads the whole bundle, including the polyfills, but
not the app or the update client.

- A file only goes through the plugins that change it, and [SWC does the rest](babel-cache.md#which-plugins-run).
- One [worker](../hot/worker.cjs) per platform stays loaded and transforms edits
  one after another, because loading Babel for each edit would take longer than
  the edit. It is one of the workers of the first build, which has the plugins loaded.
- A change to `babel.config.js`, a plugin, or a file that a plugin reads
  transforms the whole app again. See [what is tracked](babel-cache.md#external-inputs).
- In bundle mode, an update reaches only the main runtime. An edit to a worklet,
  or to a module that a worklet imports, reloads the app.
