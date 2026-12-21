'use strict';

// npm can report the JS packages as installed even when optional native
// bindings are missing. Exercise the actual TSX path used by the server.
const {compile} = require('../transform/engine.cjs');
async function main() {
  const result = await compile(
    'import {View} from "react-native"; export function App(){return <View/>}',
    'Probe.tsx',{dev:true});
  if (!result?.dependencies.some(edge=>edge.name==='react-native' && edge.data.isESMImport)
      || !result.sourcemap?.mappings || !result.code.includes('$RefreshReg$'))
    throw Error('Invalid development transform');
  console.log('Native TSX transform, import conditions, source maps and React Refresh passed');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
