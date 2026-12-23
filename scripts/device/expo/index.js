import {Image} from 'expo-image';
import {router} from 'expo-router';
import {useEffect,useState} from 'react';
import {View} from 'react-native';
import Home from '@/components/home';
import Label from '../../Label';

// Same report as ../index.js, around the first screen of Expo's template. The
// value comes from .env, and the next line from the screen in explore.js.
export default function Check() {
  const [size,setSize] = useState(0);
  const [image,setImage] = useState(false);
  useEffect(()=>{
    if (!size || !image) return;
    console.log('[check] ready '+(__DEV__ ? 'dev' : globalThis.__p ? 'release' : 'Metro')+' '+process.env.EXPO_PUBLIC_CHECK);
    router.navigate('/explore');
  },[size,image]);
  return (
    <View style={{flex:1}} onLayout={event=>setSize(event.nativeEvent.layout.height)}>
      <Home />
      <Label />
      <Image source={require('@/assets/images/expo-logo.png')} style={{width:1,height:1}} onLoad={()=>setImage(true)}
        onError={event=>console.log('[check] image failed '+event.error)} />
    </View>
  );
}
