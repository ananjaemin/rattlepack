import * as React from 'react';
import {AppRegistry,TextInput} from 'react-native';
import {KeyboardAwareScrollView,KeyboardProvider,KeyboardToolbar} from 'react-native-keyboard-controller';

AppRegistry.registerComponent('keyboard-controller',()=>()=>(
  <KeyboardProvider>
    <KeyboardAwareScrollView><TextInput placeholder="name" /></KeyboardAwareScrollView>
    <KeyboardToolbar />
  </KeyboardProvider>
));
