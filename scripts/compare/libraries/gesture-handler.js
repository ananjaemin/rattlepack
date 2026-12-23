import * as React from 'react';
import {AppRegistry,Text,View} from 'react-native';
import {Gesture,GestureDetector,GestureHandlerRootView,RectButton} from 'react-native-gesture-handler';

function Screen() {
  const [count,setCount] = React.useState(0);
  const tap = Gesture.Tap().runOnJS(true).onEnd(()=>setCount(value=>value+1));
  const pan = Gesture.Pan().runOnJS(true).minDistance(4);
  return (
    <GestureHandlerRootView>
      <GestureDetector gesture={Gesture.Race(tap,pan)}><View><Text>{count}</Text></View></GestureDetector>
      <RectButton onPress={()=>setCount(9)}><Text>button</Text></RectButton>
    </GestureHandlerRootView>
  );
}
AppRegistry.registerComponent('gesture-handler',()=>Screen);
