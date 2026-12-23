# Source resolver and graph reference

Experimental React Native source resolver for Apple Silicon. The CLI runs a
Rattle executable with an order-preserving package.json reader written in Rattle.

```sh
./rattle-darwin setup
npm ci
npm test
./rattlepack resolve metro-resolver --from src/main.rt --platform ios
```

Pass an importer file to --from. The CLI prints a real path on success, exits
1 for resolution failure and 2 for usage errors. It handles relative and
absolute paths, ancestor node_modules, scoped subpaths, directory indexes and
string entries in react-native, browser, main order. Exact files win, followed
by js, jsx, json, ts, tsx. Within each extension the order is platform,
native, plain. Tests compare with metro-resolver 0.88.2.

For bare packages, exports take precedence over legacy probing. Exact subpaths
precede wildcard patterns. Conditional objects follow declaration order with
react-native, default and either require (default) or import (--import) active.
An export target must match a file directly. Invalid, blocked or missing
targets fall back to legacy lookup without reproducing Metro warnings.
The metro:runtime/ and metro:babel-runtime/ aliases search ancestor node_modules
and can differ from Metro in projects with multiple runtime installations.

`resolve` and `batch` do not apply the settings of [`rattlepack.json`](config.md).

Use `./rattlepack batch requests.tsv` to reuse parsed manifests for one run.
Each line has four tab-separated fields (origin file, request, platform,
import or require). Output has one path per line, blank for a miss. A module
that a package map disables is printed as `\0rattle:empty`, starting with a NUL.
`resolve` prints a blank line for it, exits 0 and explains the result on stderr.
Inputs cannot contain tabs or newlines. Keep the filesystem stable during replay.
See [RN benchmark](../bench/README.md) and [measurements](../bench/results.json).

Object maps in `react-native`, `browser` and `main` follow the defaults of
metro-config 0.88: files, packages and the package entry can be redirected, and
`false` replaces a module with an empty one. When a package has exports, the
map applies to the exported file. Package imports (#), Haste, custom search
paths and Metro's virtual filesystem are outside this first version. Use trusted
projects with valid package.json files. This is a subset of Metro resolution.

A module can `import` and `require` the same package. Each form follows its own
exports condition, so the two can load different files, as in Metro.

In bundle builds, `require()` and `import()` need a path that is known at build
time: a string, or strings joined with `+`. Any other path fails the build, except
that `require()` inside `node_modules` throws when it runs, as in Metro. One case
is stricter than Metro: a path held in a `const` variable fails development
builds. `require.resolveWeak` always needs a known path. It puts the module in the
bundle without running it.

`require.context(directory, recursive, pattern, mode)` works as in Metro, with the
modes `sync`, `eager`, `lazy` and `lazy-once`. The arguments must be known at build
time too. `start` and `bundle --watch` pick up files added to the directory.

See [differences from Metro](metro.md) for the rest of the bundle.

## Compare inside Metro

After npm run build, wrap the existing configuration before exporting it.
Adjust the require path to point to this checkout.

```js
const {compareResolver} = require('./metro.cjs');
config.resolver.resolveRequest = compareResolver(config.resolver.resolveRequest);
```

This diagnostic hook compares successful platform-specific source resolutions,
logs differences and returns Metro's result. It starts a synchronous child
process per lookup, so disable it for normal development and benchmarks.

# Rattle Darwin

Local build and run commands for Rattle programs on Apple Silicon (macOS 13+).
Uses the [punnerud/rattle prerelease](https://github.com/punnerud/rattle/releases/tag/rattle-native-aarch64-macos-2026-12-20)
of the [Rattle compiler](https://github.com/anthropics/rattle). The compiler,
standard library, runtime and native Mach-O linker come from that community port.

```sh
./rattle-darwin setup
./rattle-darwin run examples/hello.rt
./rattle-darwin build examples/resolve.rt -o ./resolve
./resolve ./src/Button ios
./scripts/test.sh
```

Setup checks the pinned SHA-256 hashes of both release assets and keeps them
under `.darwin/`. Delete that directory to uninstall. No global installation
or Docker is needed. If the original download fails or does not match, setup
uses an unmodified [copy of the same files](https://github.com/ananjaemin/rattlepack/releases/tag/toolchain-rattle-2026-12-20)
and checks the same hashes. The older check-mac.sh probes the separate Linux bootstrap.

The driver builds one application crate using the baseline ARM64 backend and
links with `--unproved`. Use only trusted code. No proof is checked, and the
community ARM64 backend lacks the official x86 backend's verification theorem.

The resolver demo takes an extensionless path and ios or android. For each
extension (js, jsx, ts, tsx), it checks platform, native, then plain files.
It prints the first match and exits 0, exits 1 for no match, or 2 for bad usage.
It omits package resolution, assets and Metro configuration.

## FileMap

Each batch indexes directories on first use and caches file names, real paths,
directory checks and parsed manifests until the process exits. Start another
batch to pick up edits. There is no background watcher. Use
`./rattlepack batch requests.tsv --profile` to measure the initial pass, a warm pass bypassing final results, and an
all-hit replay. The first two path lists go to stdout. The third is validated
internally against the others. Timings go to stderr. Batch results (including
misses) are keyed by the full input row and expire with the batch. See the
[benchmark notes](../bench/README.md#filemap-profile) for measurement boundaries.

Importers in the same directory share ordered lookup plans by request and
import mode. The plans keep exact export targets, source probes and directory
fallbacks separate. Platform-specific candidate lists are keyed by platform
and base path. See [paired measurements](../bench/paired.json) for warm replay.

## Dependency graph

After setup and npm ci, build a source graph with the CLI.

```sh
./rattlepack graph ./index.js --platform ios --workers 4 --changed ./App.tsx
```

The entry has ID 0. IDs index the modules array and follow breadth-first
discovery in source order, independent of worker timing. Each dependency has
a request, resolved path, mode and async flag. Dynamic imports with static
targets remain in the graph. The native Rattle core reports entry-first DFS
order, cyclic strongly connected components and the affected IDs reachable
through reverse edges from repeated --changed paths. These paths must exist
in the new graph. This reports impact, without automatically scheduling a build.

Node workers parse JS/Flow with Hermes and TypeScript with Babel. A single
streaming Rattle resolver shares its indexes across the build. The default
uses up to four parser workers. JSON and common explicit assets are leaves.
This graph follows literal imports before Babel transforms. It includes
conditional branches, omits computed requests and injected helpers, and does
not resolve asset density variants. Missing static requests fail the build.

For repeat builds, call the same builder sequentially. It retains the latest
reachable source text and extracted edges, rereads contents, and re-resolves
dependencies on every build. Workers stop after each build.

```js
const {createGraphBuilder} = require('./graph/index.cjs');
const build = createGraphBuilder();
const initial = await build('./index.js', {workers: 4});
const next = await build('./index.js', {changed: ['./App.tsx']});
```

See [graph benchmark](../bench/graph.md) and [raw runs](../bench/graph.json).

## Persistent daemon and incremental graph

Use a short Unix socket path inside a private directory. The server runs in
the foreground and keeps one entry, platform, worker count and change mode
active. Switching any of them starts a fresh session. Run the client commands
from a second terminal in the same project.

```sh
./rattlepack daemon serve --socket .darwin/graph.sock
./rattlepack daemon build ./index.js --socket .darwin/graph.sock --workers 4
./rattlepack daemon build ./index.js --socket .darwin/graph.sock --workers 4 --changed ./App.tsx
./rattlepack daemon stop --socket .darwin/graph.sock
```

The default session polls metadata for source files, manifests and lookup
paths observed by the native resolver on each request. It does not watch
while idle. Keep files stable during a build. For paths with ambiguous
timestamps or changed symlink targets, pass --changed explicitly. An entry
must remain present. The server serializes clients and releases its workers
and socket on stop, SIGINT or SIGTERM.

An optional --explicit flag on every build skips metadata polling. Use this
only when the caller supplies the complete list of edits, additions, deletions
and renames via repeated --changed arguments. Missing changes can return stale
results. After a failed build, resubmit all changes since the last success.

The in-process equivalent is createSession(entry, options) from
graph/incremental.cjs. Await session.build(changedPaths) and session.close().
Treat returned graph objects as immutable. Unchanged imports reuse the prior
topology and reverse index. Edits to imports refresh the affected edges and
traverse reachable nodes in deterministic order. File layout or manifest
changes conservatively rerun resolution. The native resolver and graph-core
processes run on demand. Parser workers and graph state survive between builds.
See [incremental benchmark](../bench/incremental.md).
