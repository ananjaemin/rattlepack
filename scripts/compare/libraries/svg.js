import * as React from 'react';
import {AppRegistry} from 'react-native';
import Svg,{Circle,Defs,G,LinearGradient,Path,Stop,SvgXml,Text} from 'react-native-svg';

const Screen = ()=>(
  <>
    <Svg width="100" height="100" viewBox="0 0 10 10">
      <Defs><LinearGradient id="a"><Stop offset="0" stopColor="red" /><Stop offset="1" stopColor="#00f8" /></LinearGradient></Defs>
      <G transform="rotate(45) translate(1,2)"><Path d="M1 1h8v8z" fill="url(#a)" /></G>
      <Circle cx="5" cy="5" r="2" stroke="hsl(120,50%,50%)" onPress={()=>{}} />
      <Text x="1" y="9">label</Text>
    </Svg>
    <SvgXml xml={'<svg viewBox="0 0 2 2"><style>.a{fill:red}</style><rect class="a" width="2" height="2"/></svg>'} />
  </>
);
AppRegistry.registerComponent('svg',()=>Screen);
