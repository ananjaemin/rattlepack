'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');
const {packageDir} = require('../bundle/packages.cjs');
const {compile,decode} = require('./engine.cjs');

exports.getCacheKey = (config, opts) => {
  const key = require(config.rattleFallback).getCacheKey?.(config, opts) ?? '';
  return [key,require('@swc/core').version,require('oxc-parser/package.json').version,
    ...['engine.cjs','target.cjs','attributes.cjs','platform.cjs','calls.cjs','../graph/extract.cjs']
      .map(file => fs.readFileSync(path.join(__dirname,file),'utf8'))].join('$');
};

exports.transform = async (config, root, file, data, options, assetPath) => {
  const fallback = () => require(config.rattleFallback).transform(config,root,file,data,options,assetPath);
  if (options.type !== 'module' || config.globalPrefix) return fallback();
  const source = data.toString('utf8');
  // Metro reads the directory itself.
  if (/\brequire\s*\.\s*context\b/.test(source)) return fallback();
  const result = await compile(source, path.resolve(root,file),
    {...options,platform:options.inlinePlatform ? options.platform : undefined});
  if (!result) return fallback();
  const {code,dependencies,sourcemap} = result;
  const lines = code.split('\n');
  // Metro declares this one, the app does not.
  const metro = createRequire(path.join(packageDir(root,'metro'),'package.json'));
  const map = metro('metro-source-map').vlqMapFromBabelDecodedMap({
    mappings:[[],...decode(sourcemap.mappings)], names:sourcemap.names,
  },[lines.length,lines.at(-1).length]);
  return {dependencies, output:[{type:'js/module',
    data:{code, map, lineCount:lines.length, rattle:true}}]};
};
