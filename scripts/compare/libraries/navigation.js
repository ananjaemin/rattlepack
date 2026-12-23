import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import {NavigationContainer} from '@react-navigation/native';
import {createNativeStackNavigator} from '@react-navigation/native-stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const Home = ({navigation})=><Button title="open" onPress={()=>navigation.navigate('Details',{id:7})} />;
const Details = ({route})=><Text>details {route.params.id}</Text>;
const Main = ()=>(
  <Tabs.Navigator>
    <Tabs.Screen name="Home" component={Home} />
    <Tabs.Screen name="Other" component={()=><Text>other</Text>} />
  </Tabs.Navigator>
);
AppRegistry.registerComponent('navigation',()=>()=>(
  <NavigationContainer>
    <Stack.Navigator>
      <Stack.Screen name="Main" component={Main} />
      <Stack.Screen name="Details" component={Details} />
    </Stack.Navigator>
  </NavigationContainer>
));
