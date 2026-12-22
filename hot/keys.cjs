'use strict';

const help = 'Press r to reload the app, d for its dev menu, j for React Native DevTools, Ctrl+C to stop';

// Reads single keys from a terminal. `send` passes a command to the running
// apps and returns how many there are.
function listenForKeys({port,send,stop,input=process.stdin,log=console.log,fetch=globalThis.fetch}) {
  if (!input.isTTY) return {close() {}};
  const origin = 'http://127.0.0.1:'+port;
  let targets = [];
  function command(method,message) {
    log(send(method) ? message : 'No app is connected');
  }
  async function open({id}) {
    const {ok,status} = await fetch(origin+'/open-debugger?target='+encodeURIComponent(id),{method:'POST'});
    if (!ok) log('Cannot open React Native DevTools ('+status+')');
  }
  async function choose() {
    const response = await fetch(origin+'/json/list');
    const found = response.ok ? await response.json() : [];
    if (!found.length) return log('No app is connected to React Native DevTools');
    if (found.length === 1) return open(found[0]);
    targets = found.slice(0,9);
    log(['Press the number of the app to debug:',
      ...targets.map(({title},i)=>'  '+(i+1)+'  '+title)].join('\n'));
  }
  const failed = error => log('Cannot open React Native DevTools: '+error.message);
  function press(key) {
    const target = targets[key-1];
    targets = [];
    if (target) open(target).catch(failed);
    else if (key === 'r') command('reload','Reloading the app');
    else if (key === 'd') command('devMenu','Opening the dev menu');
    else if (key === 'j') choose().catch(failed);
    // A terminal sends these as text while it passes on every key.
    else if (key === '\x03' || key === '\x04') stop();
  }
  const read = data => { for (const key of String(data)) press(key); };
  input.setRawMode(true);
  input.on('data',read).resume();
  log(help);
  return {close() {
    input.off('data',read).pause();
    input.setRawMode(false);
  }};
}

module.exports = {listenForKeys};
