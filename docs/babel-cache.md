# Babel cache and invalidation

Standalone builds and the dev server share a persistent cache across Node
processes when they run with `--babel` or `--worklets`. Use `RATTLEPACK_CACHE_DIR` to relocate it.
Keep it private. Compiled code, source maps, local paths and values inlined by
the project's compiler can appear in the cache. Only use trusted projects.

The key includes the project, entry, platform, engine files, runtime, polyfills
and map options. A digest of the worker environment invalidates stale transforms
without recording the raw environment. In a fresh process only the changed modules are
compiled, and other requests are resolved again only if [an answer can differ](reuse-proof.md).
A change to a compiler input discards the whole Babel transform set for that configuration.

Workers report CommonJS modules and synchronous file reads once when the graph
drains. Inputs include root Babel and TypeScript configuration, package locks,
nested application Babel configuration, and generated Worklets. Missing Worklet
files force regeneration. Another platform may rewrite a Worklet without
invalidating the cache if its content is identical.

## Which plugins run

Most plugins of React Native's and Expo's presets lower syntax that SWC lowers as well,
and the others have nothing to do in most files. For each file, Rattlepack asks Babel for
the resolved configuration and then [picks the plugins](../standalone/shortcut.cjs) that
can change this file. React Compiler, for example, needs a component or a hook, and
`transform-remove-console` needs the word `console`. SWC compiles what they leave. A
file that no plugin changes skips Babel.

The whole configuration still runs when

- the project uses a plugin, an option or an assumption that this list does not know,
- a file has a class, and the configuration makes functions of classes. A class body is
  always strict and such a function is not, which is enough to break an app: Rocket.Chat
  assigns to a getter in a constructor. The React Native template keeps its classes, and so
  do Expo apps,
- a file has decorators, or a module that the configuration loads lazily,
- the short way fails for any reason. Errors in your code come from Babel, too.

So a plugin of your own costs speed and never gets skipped. The words that mark a worklet
were checked against `react-native-worklets` up to 0.15. With another version, every file that
mentions Worklets, Reanimated or Gesture Handler goes through its plugin.

In Rocket.Chat and Expo's default app, the output of both ways was compared file by file. It
is not the same text. Imports that only types used are gone from TypeScript files, for
example. Reading the differences missed what classes do above. Running Rocket.Chat found
it. Neither the comparison nor that run is part of the tests.

## Incremental JS watch builds

Use `./rattlepack bundle index.js --watch --out ../app.js` with the output
outside all watched roots. Add `--babel` or `--worklets` when required.
The first build links the complete graph. A warm watcher keeps its workers,
checked dependency slots and UTF-8 module chunks. It transforms edited
JS and TS files, checks every request, key and import mode in order, then
writes the complete bundle atomically. The disk snapshot stays unchanged.

When imports change, the watcher resolves new edges and deduplicates each
layer of new JS/TS modules. It distributes transforms across the configured
workers and walks reachable modules from the entry and bootstrap roots.
Keeping the pool warm increases idle memory use compared with retaining
only one worker. The initial native link checks the full bundle. During
production watch edits the resolver process stays alive and resets its
filesystem observations between requests. The watcher assigns IDs in the
same order as a clean build, verifies unique IDs and all references, then
copies UTF-8 factory bodies and writes the updated IDs and dependency
arrays into one buffer. Encoded bodies are weakly keyed by transform
output. A custom capture callback still uses the full section layout.

For changes adding and removing at most 2,048 modules each, the watch
session retains one previous linked layout for an importer. When a later
edit restores the same dependency slots, the watcher reuses the checked
IDs and byte offsets. It re-reads returning JS/TS sources and checks their
SHA-256 digests against the inputs used for the saved transforms. Exact
matches need no new transform. A changed source in a returning subtree
of more than 64 modules triggers parallel rediscovery. Smaller subtrees
can refresh changed files individually after checking their dependency
slots. An intervening edit to another file invalidates the alternate layout.
This costs up to one additional JS bundle and its graph metadata in memory.
The disk cache does not store this extra layout.

Both paths require a complete batch of edits to known source files.
New JSON or asset dependencies, unresolved requests, file replacement,
unknown paths and configuration edits use full discovery. After a failed
batch, the next edit rebuilds from scratch. Development bundles, Metro mode and
forced verification use the full path.

With `--map` the watcher keeps the map of each module and where it starts in the
bundle, and writes the map again after each edit. With `--assets` it copies the
files again only when the list of assets or one of them changed. With `--hbc`
Hermes compiles the whole bundle, because its bytecode has no part per module.

Recursive watchers cover the configured roots. Up to 256 local source files
also get direct watchers for lower latency. OS event delivery can vary.
After a disk replay the first edit may pay worker and compiler startup.

## Hermes bytecode

The cache also holds the last bytecode of each project, platform and set of options.
It is used again when the bundle, the compiler and its options are the same, and its
checksum is right. The output reports `hbcCached`. `--reset-cache` compiles again.

`--hbc-map FILE` writes a map from offsets in the bytecode to the sources, which is
what a crash report of a release needs. It combines the bundle's map with the one from
Hermes and gives the same result as React Native's `compose-source-maps.js`.

## External inputs

Set `RATTLEPACK_BABEL_INPUTS` to a colon-separated list of extra file paths
relative to the app root or absolute paths. Include a matching `--watch-folder`
when live changes outside the project should trigger a rebuild. For a remote
schema, include a version variable in the environment or track a local version
file. Use `RATTLEPACK_BABEL_CACHE=0` for nondeterministic plugins.

Automatic tracking does not cover arbitrary asynchronous I/O, ESM plugin
dependencies, directory enumeration, native code, network calls or clocks.
A changed environment can cause a conservative miss. The normal snapshot size
limit is 1 GiB. Larger outputs skip disk persistence.

## Metro issue review

The checks below concern Rattlepack. No upstream issues were closed.

- [#896](https://github.com/react/metro/issues/896) and [#918](https://github.com/react/metro/issues/918)
  informed cross-process plugin and environment invalidation tests.
- [#1902](https://github.com/react/metro/issues/1902) motivated checking data
  files used by transforms. Invalidation is conservative across all transforms.
  Arbitrary graph-derived plugin values need explicit inputs.
- [#2166](https://github.com/react/metro/issues/2166) exposed empty wildcard,
  reserved path segment and numeric condition cases. Tests compare against
  Node resolution. Legacy fallback still applies where appropriate.
- [#1405](https://github.com/react/metro/issues/1405) and [#2143](https://github.com/react/metro/issues/2143)
  informed HMR tests with injected watcher failure during startup and after
  attachment. EMFILE, ENFILE and ENOSPC switch the server to polling known
  local inputs and parent directories every second. This does not cover every
  possible OS watcher failure.
- [#1266](https://github.com/react/metro/issues/1266) did not reproduce in
  iOS asset copying or HTTP lookup with an ampersand in a font filename.
  Xcode and Expo packaging were outside this check.
- [#2419](https://github.com/react/metro/issues/2419) did not reproduce in
  the standalone minifier with a conditional var assignment. The regression
  test checks execution on an empty and a populated cache.
