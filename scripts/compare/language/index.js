// Each case prints one line. Two engines that keep JavaScript, TypeScript, Flow
// and module semantics the same way print the same lines.
import {results} from './case.js';
import './modules.js';
import './classes.js';
import './syntax.js';
import './typescript.ts';
import './typescript-jsx.tsx';
import './flow.js';
import './jsx.js';
import './globals.js';
import './platform.js';
import './platform-typescript.ts';

global.__language = async()=>{
  for (const [name,run] of results) {
    let value;
    try { value = JSON.stringify(await run(),(_,item)=>item===undefined ? '[undefined]' :
      typeof item==='bigint' ? item+'n' : typeof item==='function' ? '[function '+item.name+']' : item); }
    catch (error) { value = 'throws '+error.name; }
    global.print(name+': '+value);
  }
};
