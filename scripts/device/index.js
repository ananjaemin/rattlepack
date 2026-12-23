import {useEffect,useState} from 'react';
import {AppRegistry,Image,View} from 'react-native';
import App from './App';
import {name} from './app.json';
import Label from './Label';
import crash from './crash';
import dot from './dot.png';

// Reports through the device log what run.sh waits for: the template's screen has
// a size, and an image shipped with the app loads. Metro has no __p.
function Check() {
  const [size,setSize] = useState(0);
  const [image,setImage] = useState(false);
  useEffect(()=>{
    if (!size || !image) return;
    console.log('[check] ready '+(__DEV__ ? 'dev' : globalThis.__p ? 'release' : 'Metro'));
    if (!__DEV__) crash();
  },[size,image]);
  return (
    <View style={{flex:1}} onLayout={event=>setSize(event.nativeEvent.layout.height)}>
      <App />
      <Label />
      <Image source={dot} style={{width:1,height:1}} onLoad={()=>setImage(true)}
        onError={event=>console.log('[check] image failed '+event.nativeEvent.error)} />
    </View>
  );
}

AppRegistry.registerComponent(name,()=>Check);
