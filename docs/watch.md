# Watch a source graph

Run from a built checkout with the entry and each workspace directory visible
on the local machine. Repeat --root for symlink targets outside the app.

```sh
./rattlepack watch apps/mobile/index.js --root apps/mobile --root packages --workers 4 --platform ios --debounce 80
```

The default root is the entry directory. Overlapping real directories are
deduplicated. A root must cover the real entry file. The watcher uses recursive
Node filesystem notifications, ignores .git, .darwin and node_modules/.cache
events, and batches bursts for 80 ms by default (up to two seconds of continuous
writes). A metadata check every two seconds backs up delayed notifications.
As with the daemon, keep inputs stable during a build and restart after replacing
a watched root. Watcher errors stop the process.

Read newline-delimited JSON on stdout. The first successful build emits a full
graph. Subsequent updates use the [daemon delta format](../graph/daemon.md).
Use applyDelta to merge each record with the previous snapshot. Keep output
logs outside watched roots. Build errors go to stderr, preserving the last good
revision and any pending edits for retry. SIGINT and SIGTERM close the watchers
and parser workers. This command observes source graphs, without transforming
code or writing a bundle.
