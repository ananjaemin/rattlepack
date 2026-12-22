// @flow
import {test} from './case.js';
import {type value as Type} from './unused/type.js';
import typeof Kind from './unused/typeof.js';
import {typeof value as Other,value as mixed} from './unused/mixed.js';
import again from './unused/reexport.js';

export type Shape = {|+a: number,b?: ?string|};
opaque type Id: string = string;
export interface Named { value: string }
declare var ambient: number;
declare function declared(x: number): string;

class Parent { constructor() { this.setup(); } setup(): void {} }
class Child extends Parent {
  typed: ?number;
  +covariant: string;
  given: number = 3;
  static kind: string;
  setup(): void { this.typed = 1; }
}
test('flow class fields',()=>{ const item = new Child(); return [item,Object.keys(item),Object.keys(Child)]; });
test('flow casts and predicates',()=>{
  const check = (value: mixed): value is string=>typeof value==='string';
  const id: Id = ('id': any);
  const generic = <T: {...}>(value: T,other?: string = 'x'): [T,string]=>[value,other];
  return [check('a'),id,generic({a:1}),mixed];
});
