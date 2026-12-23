import {AppRegistry,Text} from 'react-native';
import axios from 'axios';
import {debounce} from 'lodash';
import groupBy from 'lodash/groupBy';
import {addDays,format} from 'date-fns';
import {ko} from 'date-fns/locale';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import moment from 'moment';
import {from,map,reduce} from 'rxjs';

dayjs.extend(relativeTime);
const date = new Date(2024,0,31,9,5);
const results = [
  axios.create({baseURL:'https://example.com'}).getUri({url:'/a',params:{b:[1,2],c:'d e'}}),
  groupBy([1.2,1.8,2.1],Math.floor),typeof debounce(()=>{},10).cancel,
  format(addDays(date,1),'PPPP p',{locale:ko}),format(date,"yyyy-MM-dd'T'HH:mm"),
  dayjs(date).add(1,'month').format('YYYY-MM-DD'),dayjs(date).from(dayjs(date).add(3,'day')),
  moment(date).endOf('month').format('dddd, MMMM Do YYYY'),
];
from([1,2,3]).pipe(map(n=>n*2),reduce((a,b)=>a+b)).subscribe(sum=>results.push(sum));
AppRegistry.registerComponent('utilities',()=>()=><Text>{JSON.stringify(results)}</Text>);
