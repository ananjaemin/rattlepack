// Expo config plugin: "plugins": ["rattlepack"]. Release builds made by Xcode
// and Gradle then run native.cjs. It works on generated projects and on ones
// that are kept in the repository, and can run any number of times.
const fs = require('node:fs');
const path = require('node:path');
const {createRequire} = require('node:module');

// The link in node_modules, not its target. A package manager may put the
// version in the target, and the native projects would keep the old one.
function script(root) {
  for (let dir = root;; dir = path.dirname(dir)) {
    const file = path.join(dir,'node_modules/rattlepack/native.cjs');
    if (fs.existsSync(file)) return file;
    if (dir===path.dirname(dir)) throw Error('Cannot find node_modules/rattlepack from '+root);
  }
}

function xcodeEnv(text,file) {
  const kept = text.replace(/^(?:# Bundle with Rattlepack\.\n)?export CLI_PATH=.*\n?/gm,'');
  return kept+(kept && !kept.endsWith('\n') ? '\n' : '')+
    '# Bundle with Rattlepack.\nexport CLI_PATH="$PROJECT_DIR/'+file+'"\n';
}

function appBuildGradle(text,file) {
  const setting = /^([ \t]*)cliFile\s*=.*$/m;
  if (!setting.test(text)) throw Error('Expected a cliFile setting in android/app/build.gradle');
  return text.replace(setting,(_,indent)=>indent+'cliFile = file("'+file+'")');
}

module.exports = config => {
  const root = config._internal?.projectRoot ?? process.cwd();
  const {withAppBuildGradle,withDangerousMod} = createRequire(path.join(root,'package.json'))('expo/config-plugins');
  config = withAppBuildGradle(config,config=>{
    const {modResults,modRequest} = config;
    if (modResults.language!=='groovy') throw Error('Expected android/app/build.gradle in Groovy');
    modResults.contents = appBuildGradle(modResults.contents,
      path.relative(path.join(modRequest.platformProjectRoot,'app'),script(modRequest.projectRoot)));
    return config;
  });
  return withDangerousMod(config,['ios',config=>{
    const {platformProjectRoot,projectRoot} = config.modRequest;
    const file = path.join(platformProjectRoot,'.xcode.env');
    fs.writeFileSync(file,xcodeEnv(fs.readFileSync(file,'utf8'),path.relative(platformProjectRoot,script(projectRoot))));
    return config;
  }]);
};
Object.assign(module.exports,{xcodeEnv,appBuildGradle});
