import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {useNetInfo} from '@react-native-community/netinfo';

function Screen() {
  const net = useNetInfo();
  return (
    <>
      <Text>{JSON.stringify(net)}</Text>
      <Button title="save" onPress={()=>AsyncStorage.setItem('key','value')} />
    </>
  );
}
AppRegistry.registerComponent('storage',()=>Screen);
