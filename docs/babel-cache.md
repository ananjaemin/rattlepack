# Babel cache and invalidation

Standalone production builds with `--babel` or `--worklets` share a persistent
cache across Node processes. Use `RATTLEPACK_CACHE_DIR` to relocate it.
Keep it private. Compiled code, source maps, local paths and values inlined by
the project's compiler can appear in the cache. Only use trusted projects.

The key includes the project, entry, platform, engine files, runtime, polyfills
and map options. A digest of the worker environment invalidates stale transforms
without recording the raw environment. In a fresh process a changed source triggers graph discovery
and content hashing. Unchanged transforms can still be reused. A change to a
compiler input discards the whole Babel transform set for that configuration.

Workers report CommonJS modules and synchronous file reads once when the graph
drains. Inputs include root Babel and TypeScript configuration, package locks,
nested application Babel configuration, and generated Worklets. Missing Worklet
files force regeneration. Another platform may rewrite a Worklet without
invalidating the cache if its content is identical.

## Incremental JS watch builds

Use `./rattlepack bundle index.js --watch --out ../app.js` with the output
outside all watched roots. Add `--babel` or `--worklets` when required.
The first build links the complete graph. A warm watcher keeps one worker,
the checked dependency slots and UTF-8 module chunks. It transforms edited
JS and TS files, checks every request, key and import mode in order, then
writes the complete bundle atomically. The disk snapshot stays unchanged.

A new dependency, deletion, rename, unknown path, configuration edit or
failed batch triggers full discovery on the next build. Maps, asset copying,
Hermes compilation, Metro mode and forced verification use the full path.
Recursive watchers cover the configured roots. Up to 256 local source files
also get direct watchers for lower latency. OS event delivery can vary.
After a disk replay the first edit may pay worker and compiler startup.

## External inputs

Set `RATTLEPACK_BABEL_INPUTS` to a colon-separated list of extra file paths
relative to the app root or absolute paths. Include a matching `--watch-folder`
when live changes outside the project should trigger a rebuild. For a remote
schema, include a version variable in the environment or track a local version
file. Use `RATTLEPACK_BABEL_CACHE=0` for nondeterministic plugins.

Automatic tracking does not cover arbitrary asynchronous I/O, ESM plugin
dependencies, directory enumeration, native code, network calls or clocks.
A changed environment can cause a conservative miss. The normal snapshot size
limit is 128 MiB. Larger outputs skip disk persistence.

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
