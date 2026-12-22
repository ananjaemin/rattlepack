'use strict';
const {extract} = require('../graph/extract.cjs');

// Everything except require("name"), for a cheap first look.
const unusual = /\brequire\s*(?:\.\s*(?:context|resolveWeak|unstable_importMaybeSync)\b|\((?!\s*(["'])(?:(?!\1).)*\1\s*\)))/;

function find(code, file) {
  const calls = [];
  extract(code, file, calls);
  return calls;
}

// Dependencies are fixed at build time, so a call that picks its module while
// the app runs would only fail there. Follow Metro: report it in app code, and
// leave require() in a package to throw if it is ever reached. Look at the
// output first, because SWC has dropped the branches this build cannot reach.
function check(body, source, file) {
  if (!unusual.test(body) || !/\brequire\b|\\u|\bimport\s*\(/.test(source)) return;
  const vendor = /(^|[/\\])node_modules[/\\]/.test(file);
  if (vendor && !/\bimport\s*\(/.test(source)) return;
  if (!find(body, 'output.js').length) return;
  const call = find(source, file).find(({kind}) => !vendor || kind === 'import()');
  if (!call) {
    if (vendor) return;
    throw new SyntaxError(file + ' Cannot tell which module a require() or import() loads. Use a plain string.');
  }
  const {kind, line, column} = call;
  const reason = kind === 'import()' || kind === 'require()' ?
    kind + ' needs one path that is known at build time, such as ' + kind.replace(')', '"./file")') :
    kind + ' is not supported';
  throw new SyntaxError(file + ':' + line + ':' + (column + 1) + ' ' + reason +
    '\n' + line + ' | ' + source.split(/\r\n|[\n\r\u2028\u2029]/)[line - 1].trim());
}

module.exports = {check};
