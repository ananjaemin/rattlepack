'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawnSync} = require('node:child_process');

const binary = path.resolve(__dirname, '../.darwin/rattlepack');

// Node passes `input` over a socket. On a busy Mac the child can miss the end
// of that socket and wait forever, so hand it an unlinked file instead.
function run(args, input, maxBuffer) {
  const file = path.join(os.tmpdir(), 'rattlepack-' + randomUUID());
  const fd = fs.openSync(file, 'wx+', 0o600);
  try {
    fs.unlinkSync(file);
    // Explicit positions leave the offset the child inherits at the start.
    for (let at = 0; at < input.length;) at += fs.writeSync(fd, input, at, input.length - at, at);
    const result = spawnSync(binary, args, {stdio: [fd, 'pipe', 'pipe'], maxBuffer});
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw Error(result.stderr.toString().trim() || 'Native ' + args[0] + ' failed');
    }
    return result.stdout.toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = {run, binary};
