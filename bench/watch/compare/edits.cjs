const base = `import React from 'react';
import { AppRegistry, Text } from 'react-native';
function App() { return React.createElement(Text, null, globalThis.__EDIT__); }
AppRegistry.registerComponent('WatchBench', () => App);
`;
const edits = [
  'initial',
  'content',
  'content',
  'content',
  'content',
  'content',
  'first',
  'remove',
  'readd',
].map((kind, i) => {
  const added = kind === 'first' || kind === 'readd';
  const marker = 'BENCH_EDIT_' + i;
  const source =
    base +
    'globalThis.__EDIT__="' +
    marker +
    '";\n' +
    (added ? "import * as pkg from 'lodash-es'; globalThis.__LARGE__=pkg;\n" : '');
  return { kind, source, marker, added };
});
module.exports = edits;
