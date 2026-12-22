'use strict';
const fs = require('node:fs');

// The lines around a position, drawn as Babel does. LogBox knows that format.
// Columns count from zero.
function codeFrame(source, line, column) {
  const lines = source.split(/\r\n|[\n\r\u2028\u2029]/);
  if (line > lines.length) return '';
  const first = Math.max(1, line - 2), last = Math.min(lines.length, line + 3);
  const width = String(last).length;
  // Published packages can be one long line.
  const from = column > 160 ? column - 80 : 0;
  const cut = text => text.slice(from, from + 240);
  const rows = [];
  for (let n = first; n <= last; n++) {
    rows.push(((n === line ? '> ' : '  ') + String(n).padStart(width) + ' | ' + cut(lines[n - 1])).trimEnd());
    if (n === line) {
      const before = lines[n - 1].slice(from, column).padEnd(column - from);
      rows.push(' '.repeat(width + 2) + ' | ' + before.replace(/[^\t]/g, ' ') + '^');
    }
  }
  return rows.join('\n');
}

// Splits a build error into what the app needs to show it. Errors that have a
// position start with file:line:column.
function describe(message) {
  const match = /^(\/.+?):(\d+):(\d+) (.*)/.exec(message);
  if (!match) return {message};
  const [, file, row, col, text] = match;
  const line = Number(row), column = Number(col) - 1;
  let frame = '';
  try { frame = codeFrame(fs.readFileSync(file, 'utf8'), line, column); } catch { /* It was deleted. */ }
  return {message:text, file, line, column, frame};
}

// The answer to a failed bundle request. React Native shows it before any
// JavaScript runs.
function response(message) {
  const error = describe(message);
  const place = {filename:error.file, lineNumber:error.line, column:error.column};
  return {type:'TransformError', ...place,
    message:error.frame ? error.file + ':' + error.line + ':' + (error.column + 1) + '\n' + error.message + '\n\n' + error.frame : message,
    errors:[{description:error.message, ...place}]};
}

// LogBox reads the position from the text and splits it at the last colon that
// is followed by a space.
function logBox(message) {
  const {message:text, file, line, column, frame} = describe(message);
  if (!frame) return 'TransformError ' + message;
  return 'SyntaxError: ' + file + ': ' + text.replaceAll(': ', ':\u00a0') + ' (' + line + ':' + column + ')\n\n' + frame;
}

module.exports = {codeFrame, response, logBox};
