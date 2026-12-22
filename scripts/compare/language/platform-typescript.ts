import {Platform} from 'react-native';
import {test} from './case.js';
import {value as onIOS} from './unused/on-ios.js';
import {value as onAndroid} from './unused/on-android.js';

test('ts platform',()=>[
  Platform.OS as string,
  Platform.select<string>({ios:onIOS as string,android:onAndroid})!,
  Platform.select({ios:1,default:2} as const),
]);
