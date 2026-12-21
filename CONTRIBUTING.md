# Contributing

Use an Apple Silicon Mac with Node 24. Follow the [setup steps](README.md)
and run the following before submitting a change.

```sh
npm run check
npm run test:rn
node bench/scale.cjs
git diff --check
```

The RN smoke test downloads a disposable community template, installs its
dependencies with lifecycle scripts disabled, emits iOS and Android assets,
compiles the JavaScript with Hermes, compares compatibility output with Metro,
then verifies an edit with a warm cache. It removes its temporary app on exit.
The template version is pinned. Its transitive dependencies may change.

Keep Rattle in src and Node adapters in bundle or graph. Add regression cases
for changed resolver semantics, graph invalidation or linker input handling.
Compare incremental output to a fresh graph before publishing timings.
Report hardware, versions, cache policy, sample counts and timing boundaries.
Keep private app paths, credentials, downloaded binaries and bundles out of Git.
Run app configs, compilers and local sockets only inside trusted environments.

For changes to the transform engine or hot server, run the [app benchmarks](bench/hot.md)
and [startup benchmarks](bench/startup.md) on a disposable fixture. The RN smoke suite also compiles both production
engines, checks standalone registration with mocked native modules, blocks
Metro imports during standalone builds and applies edits over real sockets
and checks map invalidation. The application runtime tests in the standalone Node
suite need RATTLEPACK_RN_ROOT set to an installed RN app.
