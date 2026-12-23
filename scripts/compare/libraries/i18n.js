import * as React from 'react';
import {AppRegistry,Button,Text} from 'react-native';
import i18n from 'i18next';
import {Trans,initReactI18next,useTranslation} from 'react-i18next';

i18n.use(initReactI18next).init({
  lng:'en',fallbackLng:'en',
  resources:{en:{translation:{hi:'Hi {{name}}',rich:'some <1>bold</1> text'}},ko:{translation:{hi:'{{name}} 안녕'}}},
});
function Screen() {
  const {t} = useTranslation();
  return (
    <>
      <Text>{t('hi',{name:'Ann'})}</Text>
      <Trans i18nKey="rich" parent={Text}>some <Text>bold</Text> text</Trans>
      <Button title="ko" onPress={()=>i18n.changeLanguage('ko')} />
    </>
  );
}
AppRegistry.registerComponent('i18n',()=>Screen);
