import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import {configureStore,createAsyncThunk,createEntityAdapter,createSlice} from '@reduxjs/toolkit';
import {Provider,useDispatch,useSelector} from 'react-redux';

const load = createAsyncThunk('items/load',async id=>({id,name:'item '+id}));
const adapter = createEntityAdapter();
const slice = createSlice({
  name:'items',
  initialState:adapter.getInitialState({count:0}),
  reducers:{add(state,{payload}) { state.count += payload; }},
  extraReducers:builder=>builder.addCase(load.fulfilled,adapter.addOne),
});
const store = configureStore({reducer:{items:slice.reducer}});
function Counter() {
  const items = useSelector(state=>state.items);
  const dispatch = useDispatch();
  return (
    <>
      <Text>{JSON.stringify(items)}</Text>
      <Button title="add" onPress={()=>dispatch(slice.actions.add(2))} />
      <Button title="load" onPress={()=>dispatch(load(3))} />
    </>
  );
}
AppRegistry.registerComponent('redux',()=>()=><Provider store={store}><Counter /></Provider>);
