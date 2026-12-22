import {test} from './case.js';

class Base {
  constructor() { this.setup(); }
  setup() {}
}
class Fields extends Base {
  plain;
  given = this.plain ?? 'none';
  static empty;
  static made = [this.name];
  ['com'+'puted'] = 1;
  arrow = ()=>this.given;
  setup() { this.plain = 'from setup'; }
}
test('fields after a base constructor',()=>{
  const item = new Fields();
  return [item,Object.keys(item),Object.keys(Fields),item.arrow()];
});
test('field over a setter',()=>{
  const calls = [];
  class Parent { set value(next) { calls.push(next); } }
  class Child extends Parent { value = 1; }
  return [Object.keys(new Child()),calls];
});
test('private members',()=>{
  class Counter {
    #count = 0;
    static #made = 0;
    #empty;
    static of() { Counter.#made++; return new Counter(); }
    #bump(by) { return this.#count += by; }
    get #double() { return this.#count*2; }
    add(by) { this.#bump(by); this.#count++; return [this.#double,this.#empty,Counter.#made]; }
    static has(item) { return #count in item; }
  }
  return [Counter.of().add(3),Counter.has(Counter.of()),Counter.has({})];
});
test('private access on the wrong object',()=>{
  class Box { #item = 1; static read(box) { return box.#item; } }
  return Box.read({});
});
test('extending built-ins',()=>{
  class Failure extends Error { constructor(message) { super(message); this.name = 'Failure'; } }
  class List extends Array { last() { return this.at(-1); } }
  const error = new Failure('no');
  return [error instanceof Failure,error instanceof Error,String(error),List.of(1,2,3).last(),
    new List(1,2) instanceof List,[...new (class extends Map {})([[1,2]])]];
});
test('super and accessors',()=>{
  class A { get kind() { return 'A'; } static make() { return new this().kind; } hi() { return 'hi '+this.kind; } }
  class B extends A { get kind() { return 'B'+super.kind; } hi() { return super.hi()+'!'; } }
  const object = {__proto__:{hi() { return 'proto'; }},hi() { return super.hi()+' own'; }};
  return [B.make(),new B().hi(),object.hi()];
});
test('new.target and calling a class',()=>{
  function Target() { return {made:new.target===Target}; }
  class Only {}
  let error;
  try { Only(); } catch (caught) { error = caught.name; }
  return [new Target().made,Target().made,error];
});
test('method enumerability',()=>{
  class Item { method() {} static other() {} }
  const seen = [];
  for (const key in new Item()) seen.push(key);
  return [seen,Object.keys(Item),Object.getOwnPropertyNames(Item.prototype)];
});
test('names',()=>{
  const arrow = ()=>{}, named = class {}, object = {method() {},'with space':()=>{},get got() { return 1; }};
  let later;
  later = function() {};
  return [arrow.name,named.name,object.method.name,object['with space'].name,later.name,(()=>{}).name,
    Object.getOwnPropertyDescriptor(object,'got').get.name];
});
