'use strict';
const fs = require('node:fs');
const {extract} = require('../graph/extract.cjs');

// The start of every error that has a position. Editors link it.
function at(file, {line, column}) {
  return file + ':' + line + ':' + (column + 1) + ' ';
}

function excerpt(source, line) {
  return '\n' + line + ' | ' + source.split(/\r\n|[\n\r\u2028\u2029]/)[line - 1].trim();
}

// Everything except require("name"), for a cheap first look.
const unusual = /\brequire\s*(?:\.\s*(?:context|resolveWeak|unstable_importMaybeSync)\b|\((?!\s*(["'])(?:(?!\1).)*\1\s*\)))/;

// require.resolveWeak("name") gives the ID that __r takes. Worklets uses it to
// load a module by ID on another runtime.
function weakCall({callee}) {
  return callee.type === 'MemberExpression' && !callee.computed &&
    callee.object.name === 'require' && callee.property.name === 'resolveWeak';
}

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
  const {kind} = call;
  const reason = kind !== 'require.context' && kind !== 'require.unstable_importMaybeSync' ?
    kind + ' needs one path that is known at build time, such as ' + kind.replace(/\(?\)?$/, '("./file")') :
    kind + ' is not supported';
  throw new SyntaxError(at(file, call) + reason + excerpt(source, call.line));
}

function unresolved(request, file) {
  const message = 'Cannot resolve ' + JSON.stringify(request);
  try {
    const source = fs.readFileSync(file, 'utf8'), positions = [];
    extract(source, file, undefined, positions);
    const found = positions.find(item => item.request === request);
    return Error(at(file, found) + message + excerpt(source, found.line));
  } catch { return Error(message + ' from ' + file); }
}

module.exports = {at, check, unresolved, weakCall};
