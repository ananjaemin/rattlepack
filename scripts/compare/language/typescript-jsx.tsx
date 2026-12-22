import {test} from './case.js';
import * as React from 'react';

const generic = <T,>(value: T): T => value;
function List<T>(props: {items: T[]; children?: React.ReactNode}) { return <>{props.items.length}{props.children}</>; }
test('tsx',()=>{
  const element = <List<number> items={[1,2]}>{generic('text')}</List>;
  return [element.props,(element.type as Function).length];
});
