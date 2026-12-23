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
- A release leaks something from the build machine into the app.
- A bundle differs from its sources in a way that weakens the app.

With `--lan`, anyone on the same network can load the bundle and its source maps. This is
[documented](docs/hot.md#devices-on-the-network), so use it only on networks you trust.

The cache and the build folder are trusted as well. Whoever can write there can change
your app.
