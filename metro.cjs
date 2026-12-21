const {spawnSync} = require('node:child_process');
const path = require('node:path');

const binary = path.join(__dirname, '.darwin', 'rattlepack');

// Diagnostic only. Metro remains authoritative for virtual files and redirects.
function compareResolver(upstream, report = console.warn) {
  return function resolveRequest(context, request, platform) {
    const result = (upstream ?? context.resolveRequest)(context, request, platform);
    if (!platform || result.type !== 'sourceFile') return result;
    const run = spawnSync(binary, [
      'resolve', request, '--from', context.originModulePath, '--platform', platform,
      ...(context.isESMImport ? ["--import"] : []),
    ], {encoding: 'utf8', timeout: 5000});
    const actual = run.status === 0 ? run.stdout.replace(/\n$/, '') : null;
    if (actual !== result.filePath) {
      report({request, platform, from: context.originModulePath, metro: result.filePath,
        rattlepack: actual, error: run.error?.message ?? run.stderr?.trim()});
    }
    return result;
  };
}

module.exports = {compareResolver};
