# Contributing

Use an Apple Silicon Mac with Node 24. Follow the [setup steps](README.md)
and run the following before submitting a change.

```sh
npm run lint
npm run format:check
npm run test:package
npm run check
npm run test:rn
node bench/scale.cjs
git diff --check
```

Biome runs before native setup in CI. Lint covers JavaScript and TypeScript
across the repository. Errors fail CI. A few existing findings remain warnings
through file-specific overrides in [biome.json](biome.json).

Run `npm run format` to apply formatting to the files in `formatter.includes`.
Add new source files to that list as you introduce them. Existing files can
adopt formatting separately to keep functional diffs readable.

Run `npm run pack:alpha` to build an installable archive in `dist/`. The script
uses the package allowlist and stages the lockfile as `transform-lock.json`.
It also builds the native binary and puts it into the archive. The checkout and
archive retain the private publishing guard. No install scripts run
automatically. After installing the archive, run `npx rattlepack doctor` on
Apple Silicon.

To release, open a pull request that bumps the version in `package.json`,
`package-lock.json` and the four READMEs, and renames the `Unreleased` section of
[CHANGELOG.md](CHANGELOG.md) to `<version> · <title>`. After it is merged and `main`
is green, push a tag for that commit, for example `git tag v0.7.0-alpha.0` then
`git push origin v0.7.0-alpha.0`. The [release workflow](.github/workflows/release.yml)
runs the full checks, builds the native binary on a Mac, publishes both to npm under the `alpha` tag with provenance and
creates the GitHub Release. npm trusts the workflow by its file name, so renaming
`release.yml` breaks publishing. The npm `latest` tag is moved by hand.

After a change to `src/graph_rules.rt`, `src/linker.rt` or `verification`, run
`npm run prove:graph` and `npm run prove:wrong`. [What is proved](docs/proofs.md)
has to stay true, so update it together with a contract.

The package smoke test needs a checkout with `npm run setup` complete.
It installs the archive into a disposable project with lifecycle scripts
disabled, runs the installed CLI without any setup, and verifies an identical
cached rebuild. Then it builds the binary from the sources in the archive, after
checking the checksums of the local compiler and library, and compares it.

`test/portable.test.cjs` builds a fixture in several ways and compares the bytes
with committed digests. When a change is meant to change the output, for example
an SWC update, replace the digests and say so in the pull request.

The RN smoke test downloads a disposable community template, installs its
dependencies with lifecycle scripts disabled, emits iOS and Android assets,
compiles the JavaScript with Hermes, compares compatibility output with Metro,
then verifies an edit with a warm cache. It removes its temporary app on exit.
The template version is pinned, and [`RN_VERSION`](docs/support.md) selects another. Its transitive dependencies may change.

`scripts/device/run.sh ios` and `scripts/device/run.sh android` run the template
on a real runtime. They launch a release build, then a development build that is
edited twice, with a broken save in between, and check that component state
survives. The dev server uses port 8081, which must be free. `ios` creates its
own simulator and deletes it; closing its window shuts it down and fails the run.
`android` installs `com.helloworld` on the device in `ANDROID_SERIAL` and removes
it afterwards. `CHECK_OUT=<dir>` keeps the device log and a screenshot. The
[workflow](.github/workflows/devices.yml) runs this on pull requests, except for
the development build on Android. `run.sh ios-hmr times.json` only measures how long
edits take to reach the screen, with Rattlepack and Metro.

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
