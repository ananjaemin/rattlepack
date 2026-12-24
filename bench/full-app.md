# Rocket.Chat full production entry

Rattlepack builds the [pinned Rocket.Chat mobile app](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e)
from index.js for iOS and Android. This comparison includes the full dependency
graph, Babel plugins, Expo streams and Worklets bundle mode. RN 0.88.2,
Metro 0.87.2, Worklets 0.14.0 and Hermes compiler 260318099.0.5 were installed
from the application lockfile on an Apple M1 Max with Node 24.22.1.

## Reproduce

Run on a trusted Apple Silicon Mac after setup. The [fixture](production.sh)
downloads public sources, installs the frozen lockfile with lifecycle scripts
disabled and applies the project's patches explicitly. It deletes the temporary
checkout and compiled files on exit.

```sh
npm run bench -- size
```

To build an existing checkout with its dependencies and patches installed, use
the following from the Rattlepack root. Substitute android for ios as needed.
[rocket.json](apps/rocket.json) turns off the detection of Expo apps, as Rocket.Chat
only uses packages from Expo and its Metro configuration is React Native's.

```sh
APP=/absolute/path/to/Rocket.Chat.ReactNative
OUT=$(mktemp -d)
cp bench/apps/rocket.json "$APP/rattlepack.json"
NODE_ENV=production ./rattlepack bundle index.js --root "$APP" --platform ios \
  --worklets --out "$OUT/app.js" \
  --hbc "$OUT/app.hbc" --hbc-compact --assets "$OUT/assets"
```

- `--babel` loads the project's Babel config in transform workers. Plugins
  can execute arbitrary project code. [Only the plugins that change a file run](../docs/babel-cache.md#which-plugins-run).
- `--worklets` enables Babel, loads the Worklets bootstrap, resolves generated
  modules created during the build and preserves the runtime ID and worklet
  hashes. The app must have its Worklets Babel plugin in bundle mode.
- Repeat `--polyfill MODULE` to run additional modules before RN setup.
- `--hbc FILE` compiles with the application's Hermes compiler using -O.
  `--hbc-compact` adds -g0 and drops debug information. This can reduce
  stack trace detail. The optional --map output maps JS to source and does
  not map bytecode offsets. Function names are not stripped by the HBC step.

## Results

The [runner](full-app.cjs) compares minified production JS and both Hermes
profiles. Each pair uses the same compiler, flags and input filename.
The [raw counts](full-app.json) exclude assets and source maps.

| Rocket.Chat | Metro (B) | Rattlepack (B) | Δ |
|---|---:|---:|---:|
| iOS · JS | 11,337,084 | 9,930,002 | −12.4% |
| iOS · Hermes | 14,572,251 | 13,830,292 | −5.1% |
| iOS · Hermes -g0 | 12,095,680 | 11,692,260 | −3.3% |
| Android · JS | 11,355,861 | 9,945,760 | −12.4% |
| Android · Hermes | 14,604,514 | 13,884,048 | −4.9% |
| Android · Hermes -g0 | 12,122,384 | 11,741,636 | −3.1% |

Both standalone builds ran with Metro imports blocked and registered
RocketChatRN in a JS VM with native module doubles. The same test loaded a
gesture-handler worklet using its numeric hash and checked its behavior on
two inputs. The compatibility adapter (`--engine metro`) produced JS byte
identical to Metro on both platforms. Different graphs and transformer
behavior prevent inferring complete runtime equivalence from these checks.

No native build, device rendering, UI thread execution, authentication,
notifications, calls, or screen navigation were tested. Build times are
in the [benchmark of real apps](apps/README.md).
