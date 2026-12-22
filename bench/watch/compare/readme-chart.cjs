'use strict';
// Draw docs/benchmark.svg for the READMEs from the medians in compare.json.
const fs = require('node:fs');
const path = require('node:path');
const { summary } = require('./summary.cjs');
const ink = '#f2fbff',
  muted = '#abbdcd',
  bar = '#4b6076';
const engines = [
  ['rp', 'Rattlepack'],
  ['metro', 'Metro'],
  ['repack', 'Re.Pack'],
];
const groups = [
  ['content', 'Edit the app entry'],
  ['first', 'Import lodash-es for the first time'],
];
const ms = (value) =>
  value.toLocaleString('en-US', {
    maximumFractionDigits: value < 10 ? 1 : 0,
  }) + ' ms';

function chart(runs) {
  const data = summary(runs);
  const max = Math.max(
    ...groups.flatMap(([kind]) => engines.map(([key]) => data[key][kind].median)),
  );
  const left = 236,
    width = 800;
  const label = groups
    .map(
      ([kind, title]) =>
        `${title}: ${engines.map(([key, name]) => `${name} ${ms(data[key][kind].median)}`).join(', ')}`,
    )
    .join('. ');
  const out = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="590" viewBox="0 0 1200 590" role="img" aria-labelledby="title desc">',
    '  <title id="title">Time from saving a file to a rebuilt bundle on disk</title>',
    `  <desc id="desc">${label}.</desc>`,
    '  <defs><linearGradient id="bg" x2="1" y2=".3"><stop stop-color="#0c1222"/><stop offset="1" stop-color="#102b34"/></linearGradient></defs>',
    '  <rect width="1200" height="590" rx="24" fill="url(#bg)"/>',
    '  <g font-family="Inter,Helvetica Neue,Arial,sans-serif">',
  ];
  const text = (x, y, size, fill, weight, value, anchor = 'start') =>
    out.push(
      `    <text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${value}</text>`,
    );
  text(62, 72, 34, ink, 700, 'From file save to rebuilt bundle');
  text(62, 108, 22, muted, 400, 'Median of 10 runs, lower is better');
  groups.forEach(([kind, title], g) => {
    const top = 168 + g * 196;
    text(62, top, 25, ink, 600, title);
    engines.forEach(([key, name], i) => {
      const y = top + 24 + i * 44;
      const value = data[key][kind].median;
      const own = key === 'rp';
      const size = Math.max(4, Math.round((width * value) / max));
      const r = Math.min(4, size / 2);
      text(left - 18, y + 22, 23, own ? ink : muted, own ? 700 : 400, name, 'end');
      out.push(
        `    <path fill="${own ? '#42e5b8' : bar}" d="M${left} ${y}h${size - r}a${r} ${r} 0 0 1 ${r} ${r}v${28 - 2 * r}a${r} ${r} 0 0 1-${r} ${r}h-${size - r}z"/>`,
      );
      text(left + size + 14, y + 22, 23, own ? ink : muted, own ? 700 : 400, ms(value));
    });
  });
  text(
    62,
    552,
    20,
    muted,
    400,
    'Minimal React Native 0.88.2 iOS app, production JS in watch mode, Apple M1 Max',
  );
  out.push('  </g>', '</svg>', '');
  return out.join('\n');
}
if (require.main === module) {
  const { runs } = require('./compare.json');
  fs.writeFileSync(
    path.join(__dirname, '../../../docs/benchmark.svg'),
    chart(runs),
  );
}
module.exports = { chart, ms };
