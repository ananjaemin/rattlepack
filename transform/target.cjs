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
module.exports = {es2018,es2020};
