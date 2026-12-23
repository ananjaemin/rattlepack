import * as React from 'react';
import {AppRegistry,Text} from 'react-native';
import {ApolloClient,ApolloLink,InMemoryCache,Observable,gql} from '@apollo/client';
import {ApolloProvider,useQuery} from '@apollo/client/react';

const link = new ApolloLink(({variables})=>new Observable(observer=>{
  observer.next({data:{user:{__typename:'User',id:variables.id,name:'Ann'}}});
  observer.complete();
}));
const client = new ApolloClient({link,cache:new InMemoryCache()});
const USER = gql`query User($id: ID!) { user(id: $id) { id name } }`;
function User() {
  const {loading,data,error} = useQuery(USER,{variables:{id:'1'}});
  return <Text>{loading ? 'loading' : String(error ?? data.user.name)} {JSON.stringify(client.extract())}</Text>;
}
AppRegistry.registerComponent('apollo',()=>()=><ApolloProvider client={client}><User /></ApolloProvider>);
