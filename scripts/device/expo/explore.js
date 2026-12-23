import {useFocusEffect} from 'expo-router';
import {useCallback} from 'react';
import {View} from 'react-native';
import Explore from '@/components/explore';

export default function Check() {
  useFocusEffect(useCallback(()=>console.log('[check] explore'),[]));
  return <View style={{flex:1}}><Explore /></View>;
}
