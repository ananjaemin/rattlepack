import * as React from 'react';
import {AppRegistry} from 'react-native';
import {WebView} from 'react-native-webview';
import MapView,{Marker} from 'react-native-maps';
import LottieView from 'lottie-react-native';
import {Ionicons} from '@react-native-vector-icons/ionicons';

const animation = {v:'5.5.7',fr:30,ip:0,op:30,w:10,h:10,layers:[]};
const Screen = ()=>(
  <>
    <WebView source={{html:'<b>hi</b>'}} injectedJavaScript="1" onMessage={()=>{}} />
    <MapView initialRegion={{latitude:37.5,longitude:127,latitudeDelta:1,longitudeDelta:1}}>
      <Marker coordinate={{latitude:37.5,longitude:127}} title="Seoul" />
    </MapView>
    <LottieView source={animation} autoPlay loop />
    <Ionicons name="home" size={20} color="red" />
  </>
);
AppRegistry.registerComponent('native-views',()=>Screen);
