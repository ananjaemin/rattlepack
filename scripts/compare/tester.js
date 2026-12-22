// Runs every example of React Native's own test app as a screen of its own. The
// app only does so on iOS. A failing example must not hide the ones after it.
import * as React from 'react';
import {AppRegistry,ScrollView,Text,View} from 'react-native';
import list from './js/utils/RNTesterList';

class Example extends React.Component {
  state = {};
  static getDerivedStateFromError(error) { return {error}; }
  render() {
    const {error} = this.state;
    const Content = this.props.render;
    return error ? <Text>{'Failed: '+error.message}</Text> : <Content />;
  }
}

for (const {key,module} of [...list.Components,...list.APIs]) {
  const Screen = ()=>(
    <ScrollView>
      {module.examples.map((example,i)=><View key={i} testID={example.title}><Example render={example.render} /></View>)}
    </ScrollView>
  );
  AppRegistry.registerComponent(key,()=>Screen);
}
