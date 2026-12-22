import {useEffect,useState} from 'react';

// run.sh edits the word. The number shows whether state survived.
export default function Label() {
  const [id] = useState(()=>Math.random().toString().slice(2,10));
  useEffect(()=>console.log('[check] label one '+id));
  return null;
}
