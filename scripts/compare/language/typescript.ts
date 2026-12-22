import {test} from './case.js';
import {type value as TypeOnly} from './unused/type.js';
import unusedDefault from './unused/fallback.js';
import {value as unusedNamed} from './unused/named.js';
import legacy = require('./cjs/function.js');

enum Direction { Up, Down = 5, Left, Text = 'text', Computed = 'abc'.length }
enum Direction { Extra = 20 }
const enum Fixed { One = 1, Two = One*2, Name = 'n' }
declare enum Ambient { Missing }
namespace Shapes { export const sides = 4; export namespace Inner { export function area(x: number) { return x*sides; } } }
namespace Shapes { export const more = Shapes.sides+1; }
function Merged() { return Merged.label; }
namespace Merged { export const label = 'merged'; }

test('ts enums',()=>[Direction,Direction[5],Direction.Extra,Fixed.Two,Fixed.Name,Direction.Computed]);
test('ts namespaces',()=>[Shapes.sides,Shapes.more,Shapes.Inner.area(3),Merged()]);
test('ts import equals',()=>[legacy(),legacy.extra]);

class Parent { constructor() { this.setup(); } setup() {} }
class Child extends Parent {
  typed?: number;
  sure!: string;
  readonly given: number = 3;
  static kind: string;
  constructor(private secret: string,public readonly shown = 'shown') { super(); }
  setup() { this.typed = 1; this.sure = 'yes'; }
}
test('ts class fields',()=>{ const item = new Child('s'); return [item,Object.keys(item),Object.keys(Child)]; });
abstract class Shape { abstract area(): number; describe(): string { return 'area '+this.area(); } }
test('ts abstract classes',()=>new (class extends Shape { area() { return 2; } })().describe());
function over(a: string): string;
function over(a: number): number;
function over(this: void,a: any) { return a; }
test('ts erased syntax',()=>{
  const list = <const>[1,2] satisfies readonly number[];
  const item = {a:1} as unknown as {b?: {c: number}};
  let later!: number;
  const pick = <T extends object,K extends keyof T>(from: T,key: K): T[K] => from[key]!;
  return [list,item.b?.c,later,over(1),pick({z:9},'z'),(item as any)!.a];
});
export type {TypeOnly};
export interface Named { value: string }
