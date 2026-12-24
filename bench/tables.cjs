'use strict';
// Write the measured numbers into the tables and charts of the READMEs and reports:
// node bench/tables.cjs
const fs = require('node:fs');
const path = require('node:path');
const { report, cells, apps } = require('./apps/summary.cjs');
const appCharts = require('./apps/charts.cjs');
const watchChart = require('./watch/compare/readme-chart.cjs');
const { summary } = require('./watch/compare/summary.cjs');
const root = path.join(__dirname, '..');
const read = (file) => JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8'));

function appRows({ samples }) {
  return Object.keys(apps).flatMap((app) =>
    ['cold', 'edited', 'devWarm', 'update'].map((row) => cells(samples, app, row)),
  );
}

function watchRows({ runs }) {
  const data = summary(runs);
  return ['content', 'first', 'remove', 'readd'].map((kind) => {
    const [own, metro, repack] = ['rp', 'metro', 'repack'].map((name) => data[name][kind].median);
    const ratio = metro / own;
    const { ms } = watchChart;
    return `**${ms(own)}** | ${ms(metro)} | ${ms(repack)} | ${ratio.toFixed(ratio < 10 ? 1 : 0)}×`;
  });
}

function sizeRows({ platforms }) {
  return Object.values(platforms).flatMap(({ metro, standalone }) =>
    ['bytes', 'hbc', 'compact'].map((key) => {
      const [before, after] = [metro[key], standalone[key]];
      const change = (100 * (after / before - 1)).toFixed(1).replace('-', '−');
      return `${before.toLocaleString('en-US')} | ${after.toLocaleString('en-US')} | ${change}%`;
    }),
  );
}

// Replace all cells but the first of a table's rows. The translations share the
// names of the tools in the header, by which the table is found.
function fill(text, header, rows) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line.startsWith('| ') && header.test(line)) + 2;
  if (start < 2) throw Error(`No table with ${header}`);
  rows.forEach((row, i) => {
    const line = lines[start + i];
    if (!line?.startsWith('| ')) throw Error(`The table with ${header} has too few rows`);
    lines[start + i] = `| ${line.split(' | ')[0].slice(2)} | ${row} |`;
  });
  if (lines[start + rows.length].startsWith('|')) throw Error(`The table with ${header} has too many rows`);
  return lines.join('\n');
}

// Every generated file with its new content.
function render() {
  const [app, watch, size] = ['apps/results.json', 'watch/compare/compare.json', 'full-app.json'].map(read);
  const files = {};
  for (const name of ['README.md', 'README.zh-CN.md', 'README.ja.md', 'README.ko.md']) {
    let text = fs.readFileSync(path.join(root, name), 'utf8');
    text = fill(text, /\| Rattlepack \| Metro \| Metro \+ SWC \| Rollipop \|$/, appRows(app));
    text = fill(text, /\| Rattlepack \| Metro [\d.]+ \| Re\.Pack /, watchRows(watch));
    files[name] = fill(text, /\| Metro \(B\) \| Rattlepack \(B\) \|/, sizeRows(size));
  }
  const full = 'bench/full-app.md';
  files[full] = fill(fs.readFileSync(path.join(root, full), 'utf8'), /\| Metro \(B\) \|/, sizeRows(size));
  const page = 'bench/apps/README.md';
  const text = fs.readFileSync(path.join(root, page), 'utf8');
  const [from, to] = [text.indexOf('### Template'), text.indexOf('## What is compared')];
  files[page] = `${text.slice(0, from)}${report(app.samples)}\n\n${text.slice(to)}`.replace(
    /(Rattlepack is revision )`\w+`/,
    (_, start) => `${start}\`${app.revision.slice(0, 7)}\``,
  );
  for (const name of Object.keys(appCharts.charts)) files[`docs/${name}`] = appCharts.chart(app, name);
  files['docs/benchmark.svg'] = watchChart.chart(watch.runs);
  return files;
}

module.exports = { render };
if (require.main === module) {
  for (const [file, text] of Object.entries(render())) fs.writeFileSync(path.join(root, file), text);
}
