# App transforms and HMR

The development server uses the Rattlepack transform worker. A production
build can select it explicitly.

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
- [Worker](../transform/worker.cjs) converts source locations to Metro's
  format. The factory header gets an unmapped line. Metro handles vendor
  modules, assets, JSON, marked Flow code, mixed import and require uses
  of the same package, and dynamic imports detected by the engine.
- Metro 0.88.x owns the initial transformed graph, runtime and bootstrap.
  Rattle's [linker](../src/link.rt) checks the complete bundle. Repeated
  builders can reuse the last checked output on byte-identical linker input.
  An ordered signature of transform keys, source URLs, filter decisions,
  ignore policy and prelude data controls reuse of the last source map.
  The linker cache caps input at 16 MiB and the map cache caps the serialized
  map at 16 million UTF-16 code units (16 × 1024 × 1024).
- [Server](../hot/server.cjs) tracks separate snapshots per platform. The
  first GET returns a dev bundle. Edits with stable dependencies skip full
  graph building and linking. File contents are transformed as a batch.
  Failed batches keep the last successful revision and retry on the next edit.
  The next full GET links the updated sections.
- [Runtime](../hot/runtime.cjs) validates a batch before applying it through
  Metro's dev module registry and React Refresh. Inverse edges let updates
  propagate to accepting parents. Missing boundaries, changed dependency
  lists, new files, unsupported modules and batches over 64 files can reload
  the app. A reconnect can replay one missed update (up to 1 MiB per route)
  if the client's revision exactly matches its base. Otherwise the client
  reloads. Error messages retain the previous valid patch.

## Operations and limits

Use trusted local projects. The server executes app configuration and the
development runtime evaluates code received from its local WebSocket.
The HTTP and WebSocket listener binds only to 127.0.0.1. Stop the existing
packager first if it owns the port. Android needs host loopback forwarding.
The injected client owns refresh for the session and disables the built-in
Metro HMR socket. Restart after changing dependencies or configuration.

Recursive watches cover the app and Metro watch folders. Up to 256 local
source files also have direct watches and one-second metadata polling.
The event batch window is 2 ms. Edits under node_modules are ignored.

Use the default production engine for apps relying on custom Babel plugins,
worklets, decorators, nonliteral require calls or unusual module semantics.
SWC registers components and emits React hook signatures in development.
State retention across edits depends on the boundary. The hot path skips
source map generation. Full bundles still support external maps, including
relative URLs to maps stored in a different directory.

The development server serves assets from the active platform bundle under
`/assets/`. Only the density-specific URLs and hashes in the current Metro
asset manifest are accepted. The URL never becomes a filesystem path.
Custom public paths, Metro's debugger, symbolication, LAN serving and native
builds remain unsupported. On-device rendering and
component state preservation still need device verification.
