# Real apps

Release builds and the dev server of three iOS apps, started with the commands that Xcode
and a debug build use. Each value is the median of five rounds, with the range in
parentheses. [All samples](results.json) · [Script](run.cjs)

![Release builds after an edit, dev server starts and HMR updates](../../docs/apps.svg)

![Time, CPU time and memory of a first release build](../../docs/first-build.svg)

### Template

| | Rattlepack | Metro | Metro + SWC |
|---|---:|---:|---:|
| Release, empty cache | 1,179 ms (1,086–1,560) | 3,210 ms (2,939–3,744) | 1,711 ms (1,602–1,992) |
| Release after an edit | 447 ms (423–480) | 1,111 ms (1,037–1,572) | 994 ms (987–1,015) |
| Dev server to first bundle, empty cache | 1,284 ms (1,144–1,314) | 4,268 ms (3,744–4,947) | 2,085 ms (2,016–2,599) |
| Dev server to first bundle, warm cache | 431 ms (416–443) | 1,134 ms (1,052–1,141) | 1,177 ms (1,138–1,238) |
| Save to HMR update | 4.2 ms (3.9–4.7) | 111 ms (95.7–120) | 105 ms (95.5–109) |
| First save to HMR update | 9 ms (8.5–9.7) | 137 ms (128–147) | 121 ms (113–141) |
| CPU time, release with an empty cache | 4.6 s (4.4–4.8) | 14.1 s (13.7–14.8) | 4.7 s (4.4–4.9) |
| Peak memory, release with an empty cache | 635 MB (614–686) | 1,948 MB (1,916–2,011) | 1,187 MB (1,168–1,250) |
| Peak memory, dev server | 820 MB (751–843) | 2,410 MB (2,350–2,429) | 1,528 MB (1,517–1,533) |
| Cache size after a release | 8 MB (8–8) | 6 MB (6–6) | 8 MB (8–8) |

### Expo

| | Rattlepack | Metro | Metro + SWC |
|---|---:|---:|---:|
| Release, empty cache | 4,197 ms (3,941–4,688) | 9,929 ms (8,826–10,972) | 3,090 ms (2,879–3,438) |
| Release after an edit | 781 ms (726–783) | 1,889 ms (1,863–1,947) | 1,859 ms (1,841–1,902) |
| Dev server to first bundle, empty cache | 4,202 ms (4,053–5,042) | 5,424 ms (5,116–5,643) | 2,164 ms (1,950–2,303) |
| Dev server to first bundle, warm cache | 405 ms (379–406) | 1,421 ms (1,393–1,947) | 1,303 ms (1,257–1,324) |
| Save to HMR update | 25.9 ms (18.8–52.2) | 102 ms (92.5–106) | 92 ms (84.1–94.9) |
| First save to HMR update | 138 ms (127–147) | 106 ms (102–124) | 86 ms (80.2–101) |
| CPU time, release with an empty cache | 22.4 s (21.9–23.4) | 49.9 s (49.8–50.6) | 13.7 s (13.2–13.9) |
| Peak memory, release with an empty cache | 1,735 MB (1,658–1,759) | 2,622 MB (2,583–2,819) | 1,271 MB (1,213–1,282) |
| Peak memory, dev server | 1,698 MB (1,611–1,761) | 2,388 MB (2,376–2,414) | 1,055 MB (1,041–1,074) |
| Cache size after a release | 19 MB (19–19) | 28 MB (28–28) | 30 MB (30–30) |

### Rocket.Chat

| | Rattlepack | Metro |
|---|---:|---:|
| Release, empty cache | 18,901 ms (17,205–19,535) | 20,953 ms (17,506–21,222) |
| Release after an edit | 1,403 ms (1,278–1,425) | 3,941 ms (3,609–4,202) |
| Dev server to first bundle, empty cache | 19,485 ms (17,710–19,645) | 20,361 ms (19,819–21,768) |
| Dev server to first bundle, warm cache | 800 ms (800–954) | 4,443 ms (4,024–5,613) |
| Save to HMR update | 106 ms (103–152) | 230 ms (218–247) |
| First save to HMR update | 244 ms (217–308) | 219 ms (212–224) |
| CPU time, release with an empty cache | 94.8 s (91.4–99) | 127 s (124–129) |
| Peak memory, release with an empty cache | 2,932 MB (2,758–2,969) | 5,220 MB (4,991–5,542) |
| Peak memory, dev server | 3,273 MB (2,645–3,814) | 5,189 MB (4,735–5,617) |
| Cache size after a release | 76 MB (76–76) | 61 MB (61–61) |

## What is compared

| | React Native | Metro | Source |
|---|---|---|---|
| Template | 0.89.1 | 0.88.2 | `@react-native-community/template` 0.89.1 |
| Expo | 0.88.2 | 0.88.2 | `expo-template-default` 58.0.41 |
| Rocket.Chat | 0.88.2 | 0.87.2 | [5,922 modules](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e) |

- **Metro + SWC** is Metro with the transformer of
  [react-native-swc](https://github.com/oblador/react-native-swc) 0.2.0. It shows how much
  comes from replacing Babel alone.
- In the Expo app, it leaves out React Compiler, which the app turns on. Metro and
  Rattlepack run it, so they do more work there.
- It cannot build Rocket.Chat, whose aliases and decorators are Babel plugins.
- Rattlepack is revision `9d5cab8`, after 0.7.0-alpha.0. It runs the Babel configuration of
  the Expo app and Rocket.Chat, and only SWC for the template.

## Method

- An Apple M1 Max with 64 GB, macOS 27.2.1 and Node 24.22.1. Every tool uses its default
  number of workers.
- Times start with the process. A release ends when it exits, with the bundle, the source map
  and the assets written. As in Xcode with Hermes, the JS is not minified. The dev server ends
  when the client has the whole first bundle.
- An empty cache is a new directory for all caches of the tool. The disk cache of macOS stays.
- The edit appends one assignment to a screen. For HMR, a client saves 11 times and waits for
  each update to arrive. The first save is listed on its own, and the other row has the median
  of the next ten.
- Memory is the sum over all processes of the tool, so shared pages count more than once.
- The tools take turns, and the order changes in each round.

The Mac was in use. A measurement starts when 60% of it is idle, and is repeated if other
processes used more than 40% of the CPU meanwhile. That rule does not look at the times. It
discarded 58 measurements: 23 of Metro, 9 of Metro + SWC and 26 of Rattlepack.

## What is not measured

- Hermes compilation, native builds, and the time until pixels change on a device.
- Android.
- HMR edits that add imports or change many files.

## Repeat it

```sh
bash bench/apps/prepare.sh /tmp/apps
node bench/apps/run.cjs /tmp/apps 5 results.json
node bench/apps/summary.cjs results.json
node bench/apps/charts.cjs # docs/apps.svg and docs/first-build.svg, from bench/apps/results.json
```

`prepare.sh` downloads the apps and their packages. They run their own code while building.
