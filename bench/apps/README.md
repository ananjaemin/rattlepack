# Real apps

Release builds and the dev server of three iOS apps, started with the commands that Xcode
and a debug build use. Each value is the median of five rounds, with the range in
parentheses. [All samples](results.json) · [Script](run.cjs)

![Release builds after an edit, dev server starts and HMR updates](../../docs/apps.svg)

![Time, CPU time and memory of a first release build](../../docs/first-build.svg)

### Template

| | Rattlepack | Metro | Metro + SWC | Rollipop |
|---|---:|---:|---:|---:|
| Release, empty cache | 897 ms (736–1,033) | 3,911 ms (3,547–5,032) | 1,842 ms (1,628–2,306) | 694 ms (668–1,026) |
| Release after an edit | 357 ms (328–365) | 1,052 ms (1,024–1,401) | 1,010 ms (952–1,030) | 681 ms (653–726) |
| Dev server to first bundle, empty cache | 933 ms (844–1,276) | 4,300 ms (3,771–5,829) | 2,063 ms (2,009–2,825) | 1,337 ms (1,244–1,435) |
| Dev server to first bundle, warm cache | 353 ms (332–388) | 1,082 ms (1,036–1,122) | 1,139 ms (1,083–1,206) | 1,109 ms (1,085–1,114) |
| Save to HMR update | 3.9 ms (3.8–4.1) | 122 ms (109–124) | 106 ms (99.5–119) | 73 ms (70.4–75.9) |
| First save to HMR update | 6.9 ms (6.8–7.1) | 126 ms (109–148) | 117 ms (110–126) | 78.7 ms (71.3–104) |
| CPU time, release with an empty cache | 3 s (2.8–3.8) | 14.6 s (13.8–24) | 5 s (4.2–7) | 1.3 s (1.2–1.4) |
| Peak memory, release with an empty cache | 517 MB (510–552) | 1,938 MB (1,924–1,972) | 1,195 MB (1,176–1,208) | 282 MB (253–293) |
| Peak memory, dev server | 655 MB (584–671) | 2,418 MB (2,407–2,461) | 1,567 MB (1,515–1,591) | 627 MB (624–635) |
| Cache size after a release | 8 MB (8–8) | 6 MB (6–6) | 9 MB (9–9) | 7 MB (7–7) |

### Expo

| | Rattlepack | Metro | Metro + SWC |
|---|---:|---:|---:|
| Release, empty cache | 2,641 ms (2,414–3,049) | 8,528 ms (8,141–14,438) | 3,388 ms (2,916–5,696) |
| Release after an edit | 736 ms (715–751) | 1,937 ms (1,835–1,995) | 1,889 ms (1,766–2,227) |
| Dev server to first bundle, empty cache | 2,490 ms (2,455–2,838) | 4,641 ms (4,497–8,527) | 2,002 ms (1,894–3,216) |
| Dev server to first bundle, warm cache | 381 ms (366–406) | 1,329 ms (1,235–1,586) | 1,140 ms (1,124–1,201) |
| Save to HMR update | 18.5 ms (13.8–21.1) | 108 ms (95.2–112) | 91.5 ms (89.8–94.1) |
| First save to HMR update | 21.7 ms (17.5–35.2) | 106 ms (94.9–118) | 77.5 ms (76.2–95.4) |
| CPU time, release with an empty cache | 14.2 s (13.6–14.5) | 49.5 s (48.7–66.2) | 13.4 s (13.3–24.5) |
| Peak memory, release with an empty cache | 1,081 MB (1,046–1,095) | 2,701 MB (2,670–2,826) | 1,262 MB (1,221–1,283) |
| Peak memory, dev server | 1,044 MB (989–1,074) | 2,501 MB (2,403–2,586) | 1,073 MB (1,058–1,089) |
| Cache size after a release | 20 MB (20–20) | 28 MB (28–28) | 30 MB (30–30) |

### Rocket.Chat

| | Rattlepack | Metro |
|---|---:|---:|
| Release, empty cache | 11,724 ms (11,536–14,303) | 19,126 ms (17,069–20,049) |
| Release after an edit | 1,168 ms (1,120–1,234) | 3,739 ms (3,663–4,121) |
| Dev server to first bundle, empty cache | 11,918 ms (11,677–13,342) | 18,761 ms (17,011–22,517) |
| Dev server to first bundle, warm cache | 673 ms (646–709) | 3,821 ms (3,402–4,018) |
| Save to HMR update | 104 ms (100–138) | 217 ms (210–245) |
| First save to HMR update | 135 ms (125–202) | 225 ms (206–244) |
| CPU time, release with an empty cache | 66.6 s (65.1–69.6) | 123 s (122–127) |
| Peak memory, release with an empty cache | 3,023 MB (2,887–3,456) | 5,132 MB (4,964–5,319) |
| Peak memory, dev server | 2,583 MB (2,493–2,597) | 5,127 MB (4,889–5,331) |
| Cache size after a release | 73 MB (73–73) | 61 MB (61–61) |

## What is compared

| | React Native | Metro | Source |
|---|---|---|---|
| Template | 0.89.1 | 0.88.2 | `@react-native-community/template` 0.89.1 |
| Expo | 0.88.2 | 0.88.2 | `expo-template-default` 58.0.41 |
| Rocket.Chat | 0.88.2 | 0.87.2 | [5,921 modules](https://github.com/RocketChat/Rocket.Chat.ReactNative/tree/69a5449809c7211b8b4aca1c471413484a28454e) |

- **Metro + SWC** is Metro with the transformer of
  [react-native-swc](https://github.com/oblador/react-native-swc) 0.2.0. It shows how much
  comes from replacing Babel alone.
- In the Expo app, it leaves out React Compiler, which the app turns on. Metro and
  Rattlepack run it, so they do more work there.
- It cannot build Rocket.Chat, whose aliases and decorators are Babel plugins.
- **Rollipop** is [Rollipop](https://github.com/rollipop-dev/rollipop) 1.0.0-beta.6, which is built on
  Rolldown and runs no Babel by default. It is only measured with the template and is not
  in the charts.
- Rattlepack is revision `19235a6`, which has the code of 0.8.0-alpha.0. For the Expo app and Rocket.Chat it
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
discarded 19 measurements: 9 of Metro, 4 of Rollipop, 3 of Metro + SWC and 3 of Rattlepack.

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
