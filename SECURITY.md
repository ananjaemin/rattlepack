# Security policy

## Report a problem

Please don't describe a vulnerability in a public issue. Open the repository's
[Security tab](https://github.com/ananjaemin/rattlepack/security) and choose
**Report a vulnerability**. If that button is missing, open an issue that only asks
for a private contact.

Say which version you use, what an attacker needs, and how to reproduce it. This is a
small project without a guaranteed response time.

## Supported versions

Only the newest release gets fixes. Alphas have no maintained older lines.

## What counts

Rattlepack runs the code of the project it builds: Babel configuration, plugins, Expo's
app config and the installed packages. A project that you don't trust can do anything
your account can, and that is not a vulnerability. We do want to hear about these:

- The [dev server](docs/hot.md) answers other machines without `--lan`, or a web page of
  another site can read from it or send to it.
- A request reads a file outside the project and its watch folders.
- A build writes outside its output and cache folders.
- `setup` accepts a download with the wrong SHA-256 digest.
- The native binary in the npm package differs from one that you
  [build from its sources](#the-native-binary).
- A release leaks something from the build machine into the app.
- A bundle differs from its sources in a way that weakens the app.

With `--lan`, anyone on the same network can load the bundle and its source maps. This is
[documented](docs/hot.md#devices-on-the-network), so use it only on networks you trust.

The cache and the build folder are trusted as well. Whoever can write there can change
your app.

## The native binary

After 0.7, the npm package contains the native binary, so nobody has to download a
compiler. The release workflow builds it on a Mac in a job that installs no npm
packages, and npm's provenance names the commit and the workflow. The workflow prints the
digest. You can also build the binary yourself in a checkout of the release:

```sh
./rattlepack setup --from-source
shasum -a 256 .darwin/rattlepack
```

The build gives the same bytes in every folder and at every time. The pinned compiler
links on its own and uses nothing from Xcode.
