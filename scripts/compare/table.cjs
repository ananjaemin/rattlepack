// Writes the results of the library screens into docs/compatibility.md.
const fs = require('node:fs'), path = require('node:path');
const versions = require('./libraries/versions.json');

const page = path.resolve(__dirname,'../../docs/compatibility.md');
const [start,end] = ['<!-- npm run compare -- --libraries -->\n','\n<!-- end -->'];

// The packages a screen imports itself.
function packages(screen) {
  const source = fs.readFileSync(path.join(__dirname,'libraries',screen+'.js'),'utf8');
  return [...new Set([...source.matchAll(/(?:from |import |require\()'((?:@[^/']+\/)?[^/'.]+)/g)].map(match=>match[1]))]
    .filter(name=>versions[name]).sort();
}

// One row per package of [{name,babel,different}]. `different` lists the builds
// that did not match Metro's.
function table(screens) {
  const rows = new Map();
  for (const {name,babel,different} of screens) for (const item of packages(name)) {
    const row = rows.get(item) ?? {links:[],different:[]};
    row.babel ||= babel;
    row.different.push(...different);
    row.links.push(`[${name}](../scripts/compare/libraries/${name}.js)`);
    rows.set(item,row);
  }
  const lines = [...rows].sort(([a],[b])=>a<b ? -1 : 1).map(([item,{babel,different,links}])=>
    `| ${item} | ${versions[item]} | ${babel ? '`--babel`' : 'default'} | ` +
      `${different.length ? 'Differs: '+[...new Set(different)].join(', ') : 'Same as Metro'} | ${links.join(', ')} |`);
  const others = Object.keys(versions).filter(name=>!rows.has(name));
  return ['| Package | Version | Engine | Result | Screen |','|---|---|---|---|---|',...lines,'',
    'They were installed with '+others.map(name=>name+' '+versions[name]).join(', ')+'.'].join('\n');
}

const read = ()=>fs.readFileSync(page,'utf8');
const current = ()=>read().split(start)[1].split(end)[0];
function write(screens) {
  const text = read();
  fs.writeFileSync(page,text.split(start)[0]+start+table(screens)+end+text.split(end)[1]);
}
module.exports = {table,current,write,packages};
