'use strict';

// Hermes parses let and const but, unless block scoping is switched on, gives
// every closure created in a loop the same binding. It also rejects async
// generators. React Native's Babel preset lowers both, so SWC must as well.
// SWC only accepts extra passes with env, hence browser versions for targets.
const hermes = ['transform-block-scoping','transform-async-generator-functions'];
const es2018 = {targets:{chrome:'64'},include:hermes};
const es2020 = {targets:{chrome:'91'},include:[...hermes,'transform-logical-assignment-operators',
  'transform-numeric-separator','transform-class-properties','transform-private-methods',
  'transform-private-property-in-object','transform-class-static-block']};

// React Native's Babel preset assigns class fields and leaves out the ones
// without a value. Defining them would reset what a base constructor stored.
const assumptions = {setPublicClassFields:true};

// Metro runs modules as sloppy code unless they ask for strict mode. Older
// packages rely on it: they read the global object from `this`, assign to
// undeclared names or write to frozen objects.
const commonjs = {type:'commonjs',strictMode:false,allowTopLevelThis:true};

// SWC takes reading or deleting a global for harmless and, by default, moves
// calls past it. In `const ok = install(); delete globalThis.holder;` the delete
// came first, and Reanimated could not start. Each of these alone can do it.
const compress = {inline:0,reduce_vars:false,collapse_vars:false};
module.exports = {es2018,es2020,assumptions,commonjs,compress};
