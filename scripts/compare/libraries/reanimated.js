import * as React from 'react';
import {AppRegistry,Button} from 'react-native';
import Animated,{FadeIn,interpolate,useAnimatedStyle,useSharedValue,withSpring,withTiming} from 'react-native-reanimated';
import {scheduleOnUI} from 'react-native-worklets';

function Screen() {
  const x = useSharedValue(0);
  const style = useAnimatedStyle(()=>({opacity:interpolate(x.value,[0,1],[1,0.5]),transform:[{translateX:x.value}]}));
  return (
    <Animated.View style={style} entering={FadeIn.duration(200)}>
      <Button title="move" onPress={()=>{ x.value = withTiming(1); scheduleOnUI(()=>{ 'worklet'; x.value = withSpring(2); }); }} />
    </Animated.View>
  );
}
AppRegistry.registerComponent('reanimated',()=>Screen);
