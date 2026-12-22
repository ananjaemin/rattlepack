'use strict';
// Render with @resvg/resvg-js 2.6.2 on the benchmark Mac.
const fs = require('node:fs');
const { Resvg } = require('@resvg/resvg-js');
const { summary } = require('./summary.cjs');
const data = summary(JSON.parse(fs.readFileSync(process.argv[2])).runs);
const ink = '#f3f6fd', muted = '#afc0d6', rule = '#2c3c50';
const series = [
  ['rp','Rattlepack','#62f4bf',1020],
  ['metro','Metro','#b3a2ff',1246],
  ['repack','Re.Pack','#ffb370',1480],
];
let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1110"><rect width="1600" height="1110" fill="#0b1421"/>';
function text(x,y,value,size,color=ink,weight=500,anchor='start') {
  svg += `<text x="${x}" y="${y}" font-family="Helvetica Neue" font-weight="${weight}" font-size="${size}" fill="${color}" text-anchor="${anchor}">${value}</text>`;
}
function line(x,y,X,Y,color=rule,width=1.5) {
  svg += `<path d="M ${x} ${y} L ${X} ${Y}" stroke="${color}" stroke-width="${width}"/>`;
}
function dot(x,y,r,c,opacity=1) {
  svg += `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${opacity}"/>`;
}
const runs = data.rp.first.values.length;
const max = Math.max(...series.flatMap(([key]) => Object.values(data[key]).flatMap(row => row.values)));
const decades = Math.max(4, Math.ceil(Math.log10(max)));
function scale(ms) {
  if (ms<1 || ms>10**decades) throw Error('Expand log domain');
  return 365+492*Math.log10(ms)/decades;
}
text(66,70,'RATTLEPACK     /     REACT NATIVE',26,series[0][2],700);
text(1534,70,'iOS     •     PRODUCTION JS     •     WATCH',24,muted,600,'end');
text(62,159,'React Native rebuild times',74,ink,700);
text(67,215,`File save to bundle on disk   ·   Median of ${runs} runs   ·   Lower is better`,33,muted);
line(66,254,1534,254);
text(66,315,'Edit',29,muted);
text(612,298,'Time in ms  /  log scale',25,muted,500,'middle');
for (const [key,label,c,x] of series) {
  text(x,307,label,32,c,700,'middle');
  text(x,343,key==='rp'?'local build':key==='metro'?'0.87.2':'5.5.1 · Rspack',23,muted,500,'middle');
}
for (let ms=1; ms<=10**decades; ms*=10) {
  const x=scale(ms);
  text(x,343,ms.toLocaleString('en-US'),21,muted,500,'middle');
  line(x,363,x,906);
}
const rows=[['content','Code edit','App entry'],['first','First import','lodash-es'],['remove','Remove import','lodash-es'],['readd','Re-add import','lodash-es']];
rows.forEach(([kind,title,note],i)=>{
  const y=433+i*136;
  line(66,y-68,1534,y-68);
  text(66,y-3,title,32,ink,650);
  text(66,y+32,note,25,muted);
  series.forEach(([name,,color,x],j)=>{
    const {values,median}=data[name][kind];
    const yy=y+(j-1)*30;
    line(scale(Math.min(...values)),yy,scale(Math.max(...values)),yy,color,2);
    for (const ms of values) dot(scale(ms),yy,5.5,color,0.62);
    dot(scale(median),yy,10,color);
    dot(scale(median),yy,3.5,'#0b1421');
    text(x,y+13,median.toLocaleString('en-US',{maximumFractionDigits:1,minimumFractionDigits:1}),38,color,700,'middle');
  });
});
line(66,909,1534,909);
text(66,963,'Small dots show runs. Rings show medians. Code edits use five saves per run. All times in ms.',26,ink);
text(66,1010,'Minimal RN 0.88.2 app   ·   M1 Max   ·   Node 24.22.1   ·   3 workers for Rattlepack and Metro, Re.Pack defaults',26,muted);
text(66,1056,'Minified JS   ·   Includes watcher latency   ·   Excludes initial build, HMR, Hermes and device refresh',25,muted);
svg+='</svg>';
const width = Number(process.argv[4] || 2400);
const png = new Resvg(svg,{fitTo:{mode:'width',value:width},font:{loadSystemFonts:false,
  fontFiles:['/System/Library/Fonts/HelveticaNeue.ttc']}}).render().asPng();
fs.writeFileSync(process.argv[3],png);
