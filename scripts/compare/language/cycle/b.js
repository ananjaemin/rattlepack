import {a,seen} from './a.js';
export const b = 'b'+a();
export let late = 'early';
export const peek = ()=>seen;
export function change() { late = 'changed'; }
