import * as React from 'react';
import {AppRegistry,Button} from 'react-native';
import styled,{ThemeProvider,css} from 'styled-components/native';
import emotion from '@emotion/native';

const Title = styled.Text`
  color: ${props=>props.theme.main};
  margin: 4px 8px;
  ${props=>props.$big && css`font-size: 30px;`}
`;
const Box = emotion.View`
  padding: 2px 3px;
  border: 1px solid red;
`;
function Screen() {
  const [big,setBig] = React.useState(false);
  return (
    <ThemeProvider theme={{main:'tomato'}}>
      <Box><Title $big={big}>title</Title></Box>
      <Button title="big" onPress={()=>setBig(true)} />
    </ThemeProvider>
  );
}
AppRegistry.registerComponent('styling',()=>Screen);
