# Supported versions

Rattlepack supports the two newest minor versions of React Native. When a new one is
released, the older of the two is no longer supported.

| | Supported | Checked |
|---|---|---|
| React Native | 0.88, 0.89 | 0.88.2, 0.89.1 and the nightly build |
| Node.js | `^22.13.0`, `^24.3.0`, `>=26`, as React Native | 22, 24 and 26 |
| Metro, for `--engine metro` | 0.87, 0.88 | 0.87.2, 0.88.2 |
| Expo SDK | 58 | 58 |
| Mac | Apple Silicon | macOS 15 and 26 in CI, 27 by hand |

An older React Native may work. Problems that only occur there are not fixed.

## What is checked

`npm run test:rn` creates an app from React Native's template and builds it for iOS and
Android, with the command line tool and through React Native's own. It compares the modules
and what the code does with Metro, compiles with the Hermes compiler of that version, edits
files in a dev session, and installs the app with pnpm without hoisting.

`RN_VERSION` selects the version. It takes everything that npm does, and `previous` for the
minor before the latest:

```sh
RN_VERSION=previous npm run test:rn
RN_VERSION=nightly npm run test:rn
```

[A workflow](../.github/workflows/react-native.yml) does this every week for `previous`,
`latest` and `nightly`, each with another version of Node.js. A pull request runs it with
0.89.1. The checks [on a simulator and an emulator](../scripts/device/run.sh) and with
[libraries](compatibility.md) use 0.89.1 only.

## When a new minor is released

The workflow then tests it as `latest`. To support it:

1. Fix what fails. A new Hermes needs its checksum in `scripts/compare/run.sh`.
2. Replace the pinned version in `scripts/rn-smoke.sh`, `scripts/compare/run.sh` and
   `scripts/device/run.sh`, and in this table.
3. Remove code that only the dropped version needs.
