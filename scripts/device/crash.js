// An uncaught error in a release build. A handler like this is how crash
// reporters get the stack. run.sh looks both lines up in the source map.
function total(order) {
  return order.items.length; // here
}

export default function crash() {
  ErrorUtils.setGlobalHandler(({message,stack})=>{
    for (const line of stack.split('\n').slice(0,4)) console.log('[check] crash '+line.trim());
  });
  // Through map, because Hermes would inline a plain call and leave one frame.
  setTimeout(()=>[{}].map(total)); // and here
}
