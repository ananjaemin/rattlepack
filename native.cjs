'use strict';
// Xcode and Gradle run this file in Expo apps, in place of Expo's CLI. Both take
// one path to a script and add the flags of React Native's bundle command.
const [{options:own,func}] = require('./commands.cjs');
// Gradle always ends with --verbose, which React Native's CLI takes itself.
const options = [...own,{name:'--verbose'}];

function parse([command,...rest]) {
  // export:embed is the name Expo's template asks for.
  if (command!=='export:embed' && command!=='bundle')
    throw Error('Expected export:embed or bundle, got '+(command ?? 'no command'));
  const args = {};
  while (rest.length) {
    let flag = rest.shift();
    const equals = flag.indexOf('=');
    if (equals>0) {
      rest.unshift(flag.slice(equals+1));
      flag = flag.slice(0,equals);
    }
    const option = options.find(({name})=>name.split(' ')[0]===flag);
    if (!option) throw Error('Unsupported flag: '+flag);
    const takes = option.name.split(' ')[1];
    let value = true;
    if (takes?.startsWith('<') && !rest.length) throw Error('Expected a value after '+flag);
    if (takes && rest.length && (takes.startsWith('<') || !rest[0].startsWith('--'))) value = rest.shift();
    const key = flag.slice(2).replace(/-(.)/g,(_,letter)=>letter.toUpperCase());
    args[key] = option.parse && value!==true ? option.parse(value,args[key]) : value;
  }
  return args;
}

if (require.main===module) {
  // Xcode shows lines that start with "error:" in its list of issues.
  (async()=>func([],{root:process.cwd()},parse(process.argv.slice(2))))().catch(error=>{
    console.error('error: '+error.message);
    process.exitCode = 1;
  });
}
module.exports = {parse};
