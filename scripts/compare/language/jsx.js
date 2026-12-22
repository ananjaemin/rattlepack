import {test} from './case.js';
import * as React from 'react';

const Part = ({children,...rest})=>null;
const nested = {Deep:{Part}};
const show = element=>element && typeof element==='object' && !Array.isArray(element) ?
  {type:typeof element.type==='string' ? element.type : typeof element.type,key:element.key,
    props:Object.fromEntries(Object.entries(element.props).map(([key,value])=>[key,
      Array.isArray(value) ? value.map(show) : value?.props ? show(value) : value]))} : element;

test('jsx text',()=>show(<Part>
  first   line
  second &amp; &lt;tag&gt; &nbsp;| &#8364; {'{braces}'} &unknown;

  last{' '}
  <Part />   <Part /> tail
</Part>));
test('jsx attributes',()=>show(<Part text="a &quot;b&quot; \n c" lines="one
    two" flag data-x={1} aria-label='한' ns={<Part />} />));
test('jsx spread and key order',()=>{
  const props = {a:1,key:'spread',b:2};
  return [show(<Part {...props} a={3} />),show(<Part a={3} {...props} />),show(<Part key="own" {...{c:1}} />)];
});
test('jsx members and fragments',()=>[show(<nested.Deep.Part x />),show(<><Part /><Part key="2" /></>),
  show(<React.Fragment key="f">one</React.Fragment>)]);
test('jsx children',()=>[show(<Part>{null}</Part>),show(<Part>{[1,2]}</Part>),show(<Part>{}</Part>),
  show(<Part children="prop" />),show(<Part children="prop">child</Part>),show(<Part>{/* nothing */}x</Part>)]);
test('jsx evaluation order',()=>{
  const log = [];
  const at = name=>{ log.push(name); return name; };
  <Part a={at('a')} key={at('key')} b={at('b')}>{at('child')}</Part>;
  return log;
});
