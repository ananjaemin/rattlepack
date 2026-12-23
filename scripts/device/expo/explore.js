import {useFocusEffect} from 'expo-router';
import {useCallback} from 'react';
import {View} from 'react-native';
import Explore from '@/components/explore';
import crash from '../../crash';

export default function Check() {
  useFocusEffect(useCallback(()=>{
    console.log('[check] explore');
    if (!__DEV__) crash();
  },[]));
  return <View style={{flex:1}}><Explore /></View>;
}
