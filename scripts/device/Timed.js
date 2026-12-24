import {useLayoutEffect} from 'react';
import {Text} from 'react-native';

// Stands in for Label.js while hmr.cjs edits the word. A simulator shares the
// clock of the Mac, so the time of the frame can be compared with the save.
export default function Timed() {
  const word = 'word 0';
  useLayoutEffect(()=>{
    requestAnimationFrame(()=>console.log('[check] shown '+word+' at '+Date.now()));
  });
  return <Text>{word}</Text>;
}
