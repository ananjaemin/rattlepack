# Real apps

Release builds and the dev server of three iOS apps, started with the commands that Xcode
and a debug build use. Each value is the median of five rounds, with the range in
parentheses. [All samples](results.json) · [Script](run.cjs)

![Release builds after an edit, dev server starts and HMR updates](../../docs/apps.svg)

![Time, CPU time and memory of a first release build](../../docs/first-build.svg)

### Template

| | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| Release, empty cache | 758 ms (750–786) | 3,227 ms (3,162–3,593) | 1,723 ms (1,661–1,767) | 684 ms (674–967) |
| Release after an edit | 347 ms (342–351) | 1,094 ms (1,059–1,120) | 999 ms (986–1,005) | 644 ms (632–649) |
| Dev server to first bundle, empty cache | 862 ms (860–888) | 4,012 ms (3,974–4,068) | 2,115 ms (2,100–2,158) | 1,147 ms (1,134–1,324) |
| Dev server to first bundle, warm cache | 376 ms (356–379) | 1,084 ms (1,048–1,109) | 1,107 ms (1,088–1,123) | 1,089 ms (1,057–1,139) |
| Save to HMR update | 4.1 ms (4.1–4.2) | 117 ms (103–129) | 113 ms (102–118) | 76.9 ms (73–80.8) |
| First save to HMR update | 7.5 ms (6–8.8) | 130 ms (125–167) | 110 ms (96.9–123) | 74.8 ms (66.5–81.1) |
| CPU time, release with an empty cache | 2.9 s (2.8–3.3) | 14.6 s (14.3–14.9) | 4.8 s (4.6–5) | 1.2 s (1.2–1.4) |
| Peak memory, release with an empty cache | 494 MB (480–511) | 1,939 MB (1,924–1,984) | 1,219 MB (1,167–1,253) | 281 MB (278–299) |
| Peak memory, dev server | 636 MB (617–658) | 2,429 MB (2,419–2,457) | 1,559 MB (1,537–1,581) | 634 MB (629–654) |
| Cache size after a release | 8 MB (8–8) | 6 MB (6–6) | 9 MB (9–9) | 7 MB (7–7) |

### Expo

| | Rattlepack | Metro | Metro + SWC |
|---|---:|---:|---:|
| Release, empty cache | 2,539 ms (2,505–2,543) | 8,841 ms (8,582–9,092) | 3,092 ms (3,072–3,230) |
| Release after an edit | 782 ms (754–794) | 1,915 ms (1,877–1,962) | 1,888 ms (1,871–1,911) |
| Dev server to first bundle, empty cache | 2,619 ms (2,508–2,680) | 4,953 ms (4,883–5,059) | 2,010 ms (1,998–2,039) |
| Dev server to first bundle, warm cache | 397 ms (390–415) | 1,277 ms (1,269–1,295) | 1,154 ms (1,134–1,183) |
| Save to HMR update | 20.6 ms (19.1–27.2) | 106 ms (105–112) | 90.8 ms (76.2–96.1) |
| First save to HMR update | 20.8 ms (18.1–43) | 120 ms (102–124) | 87.4 ms (82.8–95.8) |
| CPU time, release with an empty cache | 14.3 s (14.3–14.4) | 50.6 s (50.4–51) | 13.8 s (13.7–13.9) |
| Peak memory, release with an empty cache | 1,065 MB (1,050–1,089) | 2,875 MB (2,844–2,969) | 1,261 MB (1,238–1,318) |
| Peak memory, dev server | 1,011 MB (972–1,026) | 2,521 MB (2,421–2,606) | 1,085 MB (1,041–1,101) |
| Cache size after a release | 20 MB (20–20) | 28 MB (28–28) | 30 MB (30–30) |

### Rocket.Chat

| | Rattlepack | Metro |
|---|---:|---:|
| Release, empty cache | 10,028 ms (9,907–10,440) | 18,777 ms (18,582–18,823) |
| Release after an edit | 1,172 ms (1,158–1,198) | 3,917 ms (3,908–3,923) |
| Dev server to first bundle, empty cache | 9,985 ms (9,898–10,828) | 19,282 ms (19,002–19,398) |
| Dev server to first bundle, warm cache | 666 ms (652–677) | 3,690 ms (3,688–3,713) |
| Save to HMR update | 109 ms (101–125) | 231 ms (216–237) |
| First save to HMR update | 119 ms (112–141) | 232 ms (220–242) |
| CPU time, release with an empty cache | 57.5 s (56.9–58.4) | 128 s (126–128) |
| Peak memory, release with an empty cache | 2,805 MB (2,663–3,150) | 5,238 MB (5,049–5,338) |
| Peak memory, dev server | 2,490 MB (2,350–2,686) | 4,959 MB (4,855–5,333) |
| Cache size after a release | 70 MB (70–70) | 61 MB (61–61) |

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
- **Rollipop** is [Rollipop](https://github.com/rollipop-dev/rollipop) 1.0.0-beta.6, which is built on
  Rolldown and runs no Babel by default. It is only measured with the template and is not
  in the charts.
- Rattlepack is revision `0778d9b`, after 0.7.0-alpha.0. For the Expo app and Rocket.Chat it
  reads their Babel configuration, runs the plugins that change a file and leaves the rest to
  SWC. The template only needs SWC.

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
discarded one measurement, of Metro.

## Until the screen changes

The rows above end when a client has the update. This one ends in the running app, in the
frame after React has drawn the new text:

| Template on an iOS simulator | Rattlepack | Metro |
|---|---:|---:|
| Save to the next frame | 35 ms (24–46) | 177 ms (150–202) |
| First save, both runs | 33 and 45 ms | 182 and 189 ms |

These are 40 later saves for each tool, in two runs that took turns, with a debug build of
React Native 0.89.1 and revision `066e0b7`. Each save comes 0.7 to 1 s after the
last update, at random. A simulator shares the clock of the Mac, so both ends have the same
time. It is the time of a frame in JS and not of the display. No phone was measured.

```sh
scripts/device/run.sh ios-hmr times.json
```

[All samples](frames.json)

## What is not measured

- Hermes compilation, native builds, and HMR on a physical device.
- Android.
- HMR edits that add imports or change many files.

## Repeat it

```sh
APPS=/tmp/apps npm run bench -- apps
```

This downloads the apps and their packages to `/tmp/apps`, measures, and writes the tables
and charts here and in the READMEs. The apps run their own code while building. If it stops,
the same command goes on from there. Without `APPS` it uses a temporary folder.
