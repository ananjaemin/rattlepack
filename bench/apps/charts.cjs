'use strict';
// Draw docs/apps.svg and docs/first-build.svg for the READMEs from the medians in
// results.json: node bench/apps/charts.cjs
const fs = require('node:fs');
const path = require('node:path');
const { medians, format, tools, shown, apps } = require('./summary.cjs');
const ink = '#f2fbff',
  muted = '#abbdcd',
  mint = '#42e5b8';
const colors = [mint, '#7089a1', '#40566b'];
const names = shown.map((tool) => tools[tool]);
const seconds = (ms) => (ms / 1000).toFixed(1) + ' s';
const charts = {
  'apps.svg': {
    title: 'Everyday work in real apps',
    rows: [
      ['edited', 'Release build after an edit', (value) => format(value) + ' ms'],
      ['devWarm', 'Dev server start to first bundle, warm cache', (value) => format(value) + ' ms'],
      ['update', 'Save to HMR update, after the first save', (value) => format(value) + ' ms'],
    ],
    note: 'Metro + SWC is Metro with react-native-swc.',
  },
  'first-build.svg': {
    title: 'First release build, empty cache',
    rows: [
      ['cold', 'Time', seconds],
      ['cpu', 'CPU time of all cores', (value) => format(value) + ' s'],
      ['memory', 'Peak memory', (value) => format(value) + ' MB'],
    ],
    note: 'Metro + SWC leaves out Expo’s React Compiler.',
  },
};
const side = 62,
  gap = 46,
  column = (1200 - 2 * side - 2 * gap) / 3,
  rowHeight = 210;

function chart({ samples, revision }, file) {
  const { title, rows, note } = charts[file];
  const height = 144 + rows.length * rowHeight + 62;
  const data = rows.map(([row, label, unit]) => ({
    label,
    unit,
    apps: Object.entries(apps).map(([app, name]) => ({ name, values: medians(samples, app, row) })),
  }));
  const label = data
    .map(({ label, unit, apps }) => {
      const cells = apps.map(({ name, values }) => {
        const all = values.flatMap((value, i) => (value === null ? [] : `${names[i]} ${unit(value)}`));
        return `${name}: ${all.join(', ')}`;
      });
      return `${label}. ${cells.join('; ')}.`;
    })
    .join(' ');
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="${height}" viewBox="0 0 1200 ${height}" role="img" aria-labelledby="title desc">`,
    `  <title id="title">${title}</title>`,
    `  <desc id="desc">${label}</desc>`,
    '  <defs>',
    '    <linearGradient id="bg" x2="1" y2=".3"><stop stop-color="#0c1222"/><stop offset="1" stop-color="#102b34"/></linearGradient>',
    `    <linearGradient id="mint"><stop stop-color="${mint}"/><stop offset="1" stop-color="#9dfad8"/></linearGradient>`,
    '  </defs>',
    `  <rect width="1200" height="${height}" rx="24" fill="url(#bg)"/>`,
    '  <g font-family="Inter,Helvetica Neue,Arial,sans-serif">',
  ];
  const text = (x, y, size, fill, weight, value, anchor = 'start') =>
    out.push(
      `    <text x="${Math.round(x)}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${value}</text>`,
    );
  text(side, 74, 36, ink, 700, title);
  text(side, 110, 22, muted, 400, 'Median on iOS, lower is better, bars scaled per app. Green is the gain over Metro.');
  [700, 868, 981].forEach((x, i) => {
    out.push(`    <rect x="${x}" y="54" width="20" height="20" rx="5" fill="${colors[i]}"/>`);
    text(x + 29, 71, 21, i ? muted : ink, i ? 400 : 700, names[i]);
  });
  data.forEach(({ label, unit, apps }, r) => {
    const top = 168 + r * rowHeight;
    out.push(`    <path stroke="#2a4654" d="M${side} ${top - 28}H${1200 - side}"/>`);
    text(side, top + 8, 24, ink, 600, label);
    apps.forEach(({ name, values }, c) => {
      const left = Math.round(side + c * (column + gap));
      const max = Math.max(...values);
      const gain = values[1] / values[0];
      const best = Math.min(...values.filter((value) => value !== null));
      text(left, top + 48, 21, muted, 400, name);
      text(left + column, top + 48, 23, mint, 700, gain.toFixed(gain < 10 ? 1 : 0) + '×', 'end');
      values.forEach((value, i) => {
        const y = top + 62 + i * 32;
        if (value === null) {
          text(left, y + 18, 19, muted, 400, names[i] + ' cannot build it');
          return;
        }
        const size = Math.max(5, Math.round(((column - 104) * value) / max));
        out.push(
          `    <rect x="${left}" y="${y}" width="${size}" height="22" rx="${Math.min(5, size / 2)}" fill="${i ? colors[i] : 'url(#mint)'}"/>`,
        );
        text(left + size + 11, y + 18, 20, value === best ? ink : muted, value === best ? 700 : 400, unit(value));
      });
    });
  });
  text(side, height - 34, 19, muted, 400, `Five rounds on an Apple M1 Max, Rattlepack at ${revision.slice(0, 7)}. ${note}`);
  out.push('  </g>', '</svg>', '');
  return out.join('\n');
}

if (require.main === module) {
  const results = require('./results.json');
  for (const file of Object.keys(charts)) fs.writeFileSync(path.join(__dirname, '../../docs', file), chart(results, file));
}
module.exports = { chart, charts };
