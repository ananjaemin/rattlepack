'use strict';
// Let environment variables choose the bundler, so every tool builds the same directory.
const fs = require('node:fs');
const path = require('node:path');
const base = path.resolve(process.argv[2]);
const commands = JSON.stringify(path.resolve(__dirname, '../../commands.cjs'));

for (const name of ['template', 'expo']) {
  const root = path.join(base, name);
  const config = path.join(root, 'metro.config.js');
  const original = path.join(root, 'metro.config.original.js');
  if (fs.existsSync(original)) continue;
  if (fs.existsSync(config)) fs.renameSync(config, original);
  else fs.writeFileSync(original, "module.exports = require('expo/metro-config').getDefaultConfig(__dirname);\n");
  const plugins =
    name === 'expo'
      ? "[['@react-native-swc/worklets-plugin',{pluginVersion:require('react-native-worklets/package.json').version}]]"
      : '[]';
  fs.writeFileSync(
    config,
    `const config = require('./metro.config.original.js');
module.exports = process.env.BENCH_TOOL === 'metro-swc'
  ? require('@react-native-swc/core').withSwcTransformer(config, {plugins:${plugins}})
  : config;
`,
  );
}
for (const name of ['template', 'rocket']) {
  const config = path.join(base, name, 'react-native.config.js');
  const original = path.join(base, name, 'react-native.config.original.js');
  if (fs.existsSync(original)) continue;
  if (fs.existsSync(config)) fs.renameSync(config, original);
  else fs.writeFileSync(original, 'module.exports = {};\n');
  fs.writeFileSync(
    config,
    `const commands = {rattlepack:${commands},rollipop:'rollipop/commands'}[process.env.BENCH_TOOL];
module.exports = {...require('./react-native.config.original.js'),...(commands ? {commands:require(commands)} : {})};
`,
  );
}
fs.writeFileSync(
  path.join(base, 'rocket/rattlepack.json'),
  JSON.stringify({
    expo: false,
    alias: { storybook: false, '@storybook': false },
    sourceExts: ['js', 'jsx', 'json', 'ts', 'tsx', 'mjs'],
    polyfills: ['expo/virtual/streams.js'],
  }) + '\n',
);
