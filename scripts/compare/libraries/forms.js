import * as React from 'react';
import {AppRegistry,Button,Text,TextInput} from 'react-native';
import {Controller,useForm} from 'react-hook-form';
import {Formik} from 'formik';
import * as yup from 'yup';
import {z} from 'zod';

const user = z.object({name:z.string().min(2),age:z.coerce.number().int(),role:z.enum(['a','b']).default('a')});
const schema = yup.object({email:yup.string().email().required()});
function Hook() {
  const {control,handleSubmit,formState} = useForm({defaultValues:{name:''}});
  return (
    <>
      <Controller name="name" control={control} rules={{required:'missing'}}
        render={({field})=><TextInput value={field.value} onChangeText={field.onChange} />} />
      <Text>{String(formState.errors.name?.message)}</Text>
      <Button title="hook" onPress={handleSubmit(()=>{})} />
    </>
  );
}
const Screen = ()=>(
  <>
    <Text>{JSON.stringify([user.parse({name:'ab',age:'4'}),user.safeParse({name:'a',age:1.5,role:'c'})])}</Text>
    <Hook />
    <Formik initialValues={{email:'x'}} validationSchema={schema} onSubmit={()=>{}}>
      {({errors,handleSubmit})=><><Text>{String(errors.email)}</Text><Button title="formik" onPress={handleSubmit} /></>}
    </Formik>
  </>
);
AppRegistry.registerComponent('forms',()=>Screen);
