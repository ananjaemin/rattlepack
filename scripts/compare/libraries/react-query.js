import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import {QueryClient,QueryClientProvider,useMutation,useQuery} from '@tanstack/react-query';

const client = new QueryClient();
let saved = 1;
function Value() {
  const query = useQuery({queryKey:['value'],queryFn:async()=>saved});
  const save = useMutation({mutationFn:async next=>{ saved = next; },onSuccess:()=>client.invalidateQueries({queryKey:['value']})});
  return <><Text>{query.status} {String(query.data)}</Text><Button title="save" onPress={()=>save.mutate(5)} /></>;
}
AppRegistry.registerComponent('react-query',()=>()=><QueryClientProvider client={client}><Value /></QueryClientProvider>);
