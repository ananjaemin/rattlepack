# Graph daemon and delta IPC

Run these commands from a built checkout. Put the socket in a directory
private to your user. The socket name must fit in 103 bytes.

```sh
./rattlepack daemon serve --socket .darwin/graph.sock
```

In another terminal, request an initial snapshot and retain its numeric
`revision`. The following example assumes an app in the current directory.

```sh
./rattlepack daemon build index.js --socket .darwin/graph.sock
./rattlepack daemon build index.js --socket .darwin/graph.sock --since "$REVISION" --changed App.tsx
./rattlepack daemon stop --socket .darwin/graph.sock
```

The server keeps one active session. A new entry path, platform, worker count
or change mode replaces it. Treat revisions as opaque, session-specific
numbers. A failed build leaves the previous committed revision intact.
Unchanged builds keep the same revision. Only a client holding the latest
revision can receive a delta. A missing or stale base gets a full graph.
Do not assume every response to a `--since` request is a delta.

## Node client

```js
const path = require('node:path');
const {request, applyDelta} = require('./graph/daemon.cjs');

async function update(previous) {
  const reply = await request('.darwin/graph.sock', {
    op: 'build',
    entry: path.resolve('index.js'),
    platform: 'ios',
    since: previous?.revision,
  });
  return applyDelta(previous, reply);
}
```

The client helper takes absolute entry and change paths. Use the same spelling
for the entry on subsequent calls. The CLI resolves relative paths on the
client side. Both interfaces transfer graph metadata only, without source text
or transformed JavaScript.

A delta has `delta: true`, `baseRevision`, `revision`, `stats` and `affected`.
Each `upserts` item is a complete module record for a new or changed path,
including edited modules whose dependencies stayed the same. `removed`
contains paths that left the reachable graph. When a module ID changes,
`modulePaths` lists every path in new ID order and the patch supplies both
`order` and `cycles`. Otherwise preserve omitted metadata. Resolve numeric
`affected` IDs against the new table. `applyDelta` performs this merge,
checks the base revision and also accepts a full snapshot.

By default every build checks file metadata. For clients with a complete
change feed, `--explicit` skips polling. Supply every change since the last
successful build, including additions, removals, both sides of renames and
package metadata changes. A missing hint in explicit mode can leave stale
results. Requests are serialized. Stop the server when finished to release
workers, session data and the socket.
