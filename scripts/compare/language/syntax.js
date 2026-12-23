import {test} from './case.js';

test('closures in loops',()=>{
  const list = [];
  for (let i = 0;i<3;i++) { list.push(()=>i); }
  for (const key in {a:1,b:2}) list.push(()=>key);
  for (const item of new Set([7,8])) { const twice = item*2; list.push(()=>twice); }
  let n = 0;
  while (n<2) { const own = n++; if (own) continue; list.push(()=>own); }
  return list.map(read=>read());
});
test('loop variable changed in the body',()=>{
  const list = [];
  for (let i = 0;i<6;i++) { list.push(()=>i); i++; }
  return list.map(read=>read());
});
test('labels',()=>{
  const list = [];
  outer: for (let i = 0;i<3;i++) for (let j = 0;j<3;j++) {
    if (j===2) continue outer;
    if (i===2) break outer;
    list.push(()=>[i,j]);
  }
  return list.map(read=>read());
});
test('iterators close',()=>{
  const log = [];
  const items = {[Symbol.iterator]() { let i = 0; return {next:()=>({value:i++,done:i>5}),return() { log.push('closed'); return {}; }}; }};
  for (const item of items) if (item===2) break;
  const [first,second] = items;
  return [first,second,log];
});
test('destructuring',()=>{
  const order = [];
  const take = (name,value)=>{ order.push(name); return value; };
  const {a = take('a',1),b:{c = take('c',2),...rest} = {d:4,e:5},['x']:x = null,...others} =
    {x:undefined,y:6,z:null,[Symbol.iterator]:1};
  const [p,,q = 9,...tail] = 'ab😀d';
  return [a,c,rest,x,others,p,q,tail,order];
});
test('order of computed keys',()=>{
  const order = [];
  const take = (name,value)=>{ order.push(name); return value; };
  const {a = take('a',1),[take('key','x')]:x,...others} = {x:2,y:3};
  return [a,x,others,order];
});
test('destructuring nothing',()=>{ const {a} = null; return a; });
test('spread',()=>{
  const max = (...args)=>args.length;
  return [[...'a😀b'],[...new Set([1,1,2])],[...[,1]],max(...new Map([[1,2]]),...'xyz'),{...'hi',...null,...[7]}];
});
test('spread of something not iterable',()=>[...{length:2}]);
test('object spread reads getters once',()=>{
  let reads = 0;
  const source = {get value() { return ++reads; }};
  const copy = {...source,own:1};
  return [copy.value,copy.value,reads,Object.keys(copy)];
});
test('optional chaining',()=>{
  const log = [];
  const item = {deep:{call() { return this===item.deep; }},none:null};
  return [item?.deep?.call(),item.none?.[log.push('no')],item.none?.x.y.z,item.nope?.(),delete item?.deep,'deep' in item,
    log,(item.none?.x)===undefined];
});
test('nullish and logical assignment',()=>{
  const item = {zero:0,empty:'',none:null};
  let reads = 0;
  const get = ()=>{ reads++; return item; };
  get().zero ??= 1; get().empty ||= 'filled'; get().none &&= 'no'; get().fresh ??= 'new';
  return [item,reads,0 ?? 1,null ?? undefined ?? 'last'];
});
test('generators',()=>{
  const log = [];
  function* inner() { try { const got = yield 1; log.push(got); yield 2; } finally { log.push('finally'); } return 'inner'; }
  function* outer() { log.push(yield* inner()); yield* [3,4]; }
  const run = outer();
  return [run.next(),run.next('sent'),run.next(),[...run],log];
});
test('async order',async()=>{
  const log = [];
  const step = async(name,times)=>{ for (let i = 0;i<times;i++) { log.push(name+i); await null; } return name; };
  const all = Promise.all([step('a',3),step('b',2),Promise.resolve().then(()=>log.push('then'))]);
  log.push('sync');
  return [await all,log];
});
test('async errors and finally',async()=>{
  const log = [];
  const fail = async()=>{ try { await Promise.reject(new RangeError('x')); } finally { log.push('finally'); } };
  try { await fail(); } catch (error) { log.push(error.name); }
  return log;
});
test('async generators',async()=>{
  async function* count(to) { for (let i = 0;i<to;i++) { await null; yield i; } }
  const list = [];
  for await (const item of count(3)) list.push(item);
  for await (const item of [Promise.resolve('p'),'q']) list.push(item);
  return list;
});
test('async arrows keep this and arguments',async function() {
  return (async()=>[typeof this,arguments.length])();
});
test('template literals',()=>{
  const tag = (strings,...values)=>[strings,strings.raw,values];
  const same = ()=>(strings=>strings)`x`;
  const object = {toString:()=>'string',valueOf:()=>'value',[Symbol.toPrimitive]:hint=>hint};
  return [tag`a${1}\n${2}\u{1F600}`,same()===same(),`${object}`,''+object,`line
two`];
});
test('exponent and numbers',()=>[2**10,(-2)**3,1_000_000,0b101,0o17,0xff,.1+.2,-0===0,Object.is(-0,0),1/3,1e21,0.1*3]);
test('bigint',()=>[2n**64n,BigInt(9007199254740993n)+1n,-7n/2n]);
test('regular expressions',()=>{
  const date = /(?<year>\d{4})-(?<month>\d\d)/u.exec('on 2026-12');
  return [date.groups.year,date.groups.month,'aBc'.replace(/(?<x>b)/i,'[$<x>]'),/a.c/s.test('a\nc'),
    '😀'.match(/./u)[0].length,/(?<=\$)\d+/.exec('$42')[0],[...'a1b2'.matchAll(/\d/g)].map(item=>item.index),
    /\p{L}+/u.exec('한글 x')[0]];
});
test('sticky and global state',()=>{ const re = /a/y; return [re.test('ba'),re.lastIndex,re.test('ab'),re.lastIndex]; });
test('strings',()=>[' '.length,'\x41\u{42}',"it's \"quoted\"",'\0'.length,'한😀'.split(''),'</script>']);
test('evaluation order',()=>{
  const log = [];
  const at = (name,value)=>{ log.push(name); return value; };
  at('object',{})[at('key','k')] = at('value',1);
  at('fn',(...args)=>args)(at('one',1),at('two',2));
  return [log,{[at('first','x')]:at('second',1),[at('third','y')]:at('fourth',2)},log.length];
});
test('defaults see earlier parameters',()=>{
  const run = (a,b = a+1,c = ()=>a+b,{d = c()} = {})=>{ a = 10; return [a,b,c(),d]; };
  return [run(1),run.length,((...rest)=>rest.length)(1,2)];
});
test('hoisting',()=>{ return typeof hoisted; function hoisted() {} });
test('functions in blocks',()=>{ { function block() { return 'block'; } } return typeof block; });
test('var read early',()=>{ const before = typeof later; var later = 1; return [before,later]; });
test('const read early',()=>{ const read = ()=>value; const early = read(); const value = 1; return early; });
test('catch without a binding',()=>{ try { null.x; } catch { return 'caught'; } });
test('try and finally results',()=>{ const run = ()=>{ try { return 'try'; } finally { log.push('f'); } }, log = []; return [run(),log]; });
test('switch',()=>{ const out = []; for (const x of [1,2,3]) switch (x) { case 1: out.push('one'); case 2: out.push('two'); break; default: { let x = 'd'; out.push(x); } } return out; });
test('sequence and void',()=>[(1,2),void 0,typeof undefinedName,!!document_]);
var document_;
test('symbols',()=>{ const key = Symbol('k'); const item = {[key]:1,a:2}; return [Object.keys(item),item[key],key.description,typeof key]; });
test('getter on a prototype',()=>{ const o = Object.create({get x() { return this.y; }},{y:{value:5}}); return [o.x,JSON.stringify(o)]; });
test('dead branches',()=>{ if (false) { var ghost = 1; } return [typeof ghost,(()=>{ if (__DEV__ && false) return 1; else return 2; })()]; });
test('unused expressions still run',()=>{ let n = 0; const bump = ()=>{ n++; return {}; }; bump().x; bump() && 0; +bump(); const {ignored} = bump(); return n; });
test('a getter read for its effect',()=>{ let n = 0; const o = {get x() { n++; return 1; }}; o.x; void o.x; return n; });
test('constant folding',()=>['1'+1,1+'1',[]+{},+[],+'0x10',null+1,'b'+'a'+ +'a'+'a',1<2<3,3>2>1,typeof NaN,~~-1.5,-1>>>0,5%-3,-5%3]);
