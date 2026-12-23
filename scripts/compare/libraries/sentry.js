import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import * as Sentry from '@sentry/react-native';

Sentry.init({dsn:'https://key@example.com/1',enableNative:false,tracesSampleRate:1});
const Screen = Sentry.wrap(()=>(
  <Sentry.ErrorBoundary fallback={<Text>failed</Text>}>
    <Button title="report" onPress={()=>Sentry.addBreadcrumb({message:'press'})} />
  </Sentry.ErrorBoundary>
));
AppRegistry.registerComponent('sentry',()=>Screen);
