import '../styles.css';
import {Pressable, Text, View} from 'react-native';

export default function Home() {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-white dark:bg-black">
      <View className="card bg-brand/80 w-2/3 shadow-lg">
        <Text className="title text-white ios:tracking-wide android:tracking-widest">NativeWind</Text>
      </View>
      <Pressable className="group rounded-full bg-sky-500 px-5 py-2.5 active:bg-[--accent]">
        <Text className="text-white group-active:opacity-50">Press</Text>
      </Pressable>
      <View className="animate-spin w-8 h-8 bg-green-400 md:w-16" />
    </View>
  );
}
