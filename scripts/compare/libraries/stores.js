import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import {create} from 'zustand';
import {createJSONStorage,devtools,persist} from 'zustand/middleware';
import {atom,useAtom} from 'jotai';
import {computed,makeAutoObservable} from 'mobx';
import {observer} from 'mobx-react-lite';

const memory = new Map();
const useBears = create(devtools(persist(set=>({bears:0,add:()=>set(state=>({bears:state.bears+1}))}),{
  name:'bears',storage:createJSONStorage(()=>({
    getItem:key=>memory.get(key) ?? null,setItem:(key,value)=>memory.set(key,value),removeItem:key=>memory.delete(key)})),
})));
const base = atom(1);
const double = atom(get=>get(base)*2,(get,set,value)=>set(base,value));
class Timer {
  seconds = 0;
  constructor() { makeAutoObservable(this,{minutes:computed}); }
  get minutes() { return this.seconds/60; }
  tick() { this.seconds += 30; }
}
const timer = new Timer();
const Screen = observer(()=>{
  const {bears,add} = useBears();
  const [value,setValue] = useAtom(double);
  return (
    <>
      <Text>{bears} {value} {timer.minutes} {[...memory].join()}</Text>
      <Button title="zustand" onPress={add} />
      <Button title="jotai" onPress={()=>setValue(4)} />
      <Button title="mobx" onPress={()=>timer.tick()} />
    </>
  );
});
AppRegistry.registerComponent('stores',()=>Screen);
