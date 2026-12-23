import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import BottomSheet,{BottomSheetView} from '@gorhom/bottom-sheet';

function Screen() {
  const sheet = React.useRef(null);
  return (
    <GestureHandlerRootView>
      <Button title="open" onPress={()=>sheet.current?.expand()} />
      <BottomSheet ref={sheet} snapPoints={['25%','50%']}><BottomSheetView><Text>sheet</Text></BottomSheetView></BottomSheet>
    </GestureHandlerRootView>
  );
}
AppRegistry.registerComponent('bottom-sheet',()=>Screen);
