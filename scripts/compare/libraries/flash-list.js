import * as React from 'react';
import {AppRegistry,Text} from 'react-native';
import {FlashList} from '@shopify/flash-list';

const data = Array.from({length:200},(_,i)=>({id:i,name:'row '+i}));
const Screen = ()=>(
  <FlashList data={data} keyExtractor={item=>String(item.id)} getItemType={item=>item.id%2 ? 'odd' : 'even'}
    renderItem={({item})=><Text>{item.name}</Text>} />
);
AppRegistry.registerComponent('flash-list',()=>Screen);
