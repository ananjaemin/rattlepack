'use strict';
// Print the medians of a run as Markdown: node bench/apps/summary.cjs results.json
const fs = require('node:fs');

const tools = { rattlepack: 'Rattlepack', metro: 'Metro', 'metro-swc': 'Metro + SWC', rollipop: 'Rollipop' };
const apps = { template: 'Template', expo: 'Expo', rocket: 'Rocket.Chat' };
const rows = {
  cold: ['Release, empty cache', 'ms', (s) => s.release.cold.ms],
  edited: ['Release after an edit', 'ms', (s) => s.release.edited.ms],
  devCold: ['Dev server to first bundle, empty cache', 'ms', (s) => s.dev.cold.ms],
  devWarm: ['Dev server to first bundle, warm cache', 'ms', (s) => s.dev.warm.ms],
  update: ['Save to HMR update', 'ms', (s) => median(s.dev.edits.slice(1))],
  firstUpdate: ['First save to HMR update', 'ms', (s) => s.dev.edits[0]],
  cpu: ['CPU time, release with an empty cache', 's', (s) => s.release.cold.cpuSeconds],
  memory: ['Peak memory, release with an empty cache', 'MB', (s) => s.release.cold.peakMB],
  devMemory: ['Peak memory, dev server', 'MB', (s) => s.dev.cold.peakMB],
  cache: ['Cache size after a release', 'MB', (s) => s.release.cacheMB],
};

function median(values) {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}
const format = (value) => (value < 100 ? Math.round(value * 10) / 10 : Math.round(value)).toLocaleString('en-US');

function values(samples, app, tool, row) {
  return samples.filter((sample) => sample.app === app && sample.tool === tool).map(rows[row][2]);
}

function report(samples) {
  const lines = [];
  for (const [app, title] of Object.entries(apps)) {
    const used = Object.keys(tools).filter((tool) => values(samples, app, tool, 'cold').length);
    if (!used.length) continue;
    lines.push('', `### ${title}`, '', `| | ${used.map((tool) => tools[tool]).join(' | ')} |`, `|---|${used.map(() => '---:|').join('')}`);
    for (const [row, [label, unit]] of Object.entries(rows)) {
      const cells = used.map((tool) => {
        const all = values(samples, app, tool, row);
        return `${format(median(all))} ${unit} (${format(Math.min(...all))}–${format(Math.max(...all))})`;
      });
      lines.push(`| ${label} | ${cells.join(' | ')} |`);
    }
  }
  return lines.join('\n').trim();
}

// The tools in the charts. Rollipop builds only one app, so it is only in the tables.
const shown = ['rattlepack', 'metro', 'metro-swc'];

// The median of each of them, or null where it cannot build the app.
function medians(samples, app, row, names = shown) {
  return names.map((tool) => {
    const all = values(samples, app, tool, row);
    return all.length ? median(all) : null;
  });
}

// The medians of a row in the READMEs, with the lowest one in bold.
function cells(samples, app, row) {
  const all = medians(samples, app, row, Object.keys(tools));
  const best = Math.min(...all.filter((value) => value !== null));
  return all
    .map((value) => (value === null ? '–' : value === best ? `**${format(value)} ms**` : `${format(value)} ms`))
    .join(' | ');
}

module.exports = { report, cells, medians, format, tools, shown, apps };
if (require.main === module) console.log(report(JSON.parse(fs.readFileSync(process.argv[2])).samples));
