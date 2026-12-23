import * as React from 'react';
import {AppRegistry} from 'react-native';
import {Appbar,Button,Card,Checkbox,MD3DarkTheme,PaperProvider,Text,TextInput} from 'react-native-paper';

function Screen() {
  const [on,setOn] = React.useState(false);
  return (
    <PaperProvider theme={MD3DarkTheme}>
      <Appbar.Header><Appbar.Content title="Paper" /></Appbar.Header>
      <Card><Card.Title title="card" /><Card.Content><Text variant="titleLarge">{on ? 'on' : 'off'}</Text></Card.Content></Card>
      <Checkbox status={on ? 'checked' : 'unchecked'} onPress={()=>setOn(!on)} />
      <TextInput label="name" value="x" />
      <Button mode="contained" icon="camera" onPress={()=>setOn(true)}>press</Button>
    </PaperProvider>
  );
}
AppRegistry.registerComponent('paper',()=>Screen);
