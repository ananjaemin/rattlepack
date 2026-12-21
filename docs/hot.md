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
  import and require conditions, runs esbuild for syntax lowering, automatic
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
  the app. Reconnecting clients with an old revision request a fresh bundle.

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
The app engine uses esbuild's interop and has no dedicated React hook
signature transform. State retention across edits depends on the boundary.
The development server supports bundle requests, status and hot updates.
It does not implement Metro's debugger, symbolication, separate asset HTTP
routes, LAN serving, or a native build pipeline. On-device rendering and
component state preservation still need device verification.
