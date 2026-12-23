'use strict';
// Breaks each proved file on purpose, one change at a time. The checker has to
// refuse every broken copy, or a contract says less than it seems to.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const sources = path.join(root, '.darwin/wrong-proof');

const LINKER = 'src/linker.rt';
const RULES = 'src/graph_rules.rt';
const model = (name) => `verification/proofs/${name}.antt`;
// The file, what to replace, and what the refusal has to mention.
const WRONG = [
  [LINKER, 'modules[i - 1] >= modules[i]', 'modules[i - 1] > modules[i]', 'linked-loop-i-preserved'],
  [LINKER, 'let mut i = 1;', 'let mut i = 2;', 'linked-loop-i-init'],
  [LINKER, 'references[next] < modules[at]', 'references[next] <= modules[at]', 'where it asks for `⊥`'],
  [LINKER, 'else { at += 1; }', 'else { next += 1; }', 'linked-loop-next-preserved'],
  [LINKER, 'at == modules.len() || ', '', 'linked-in_bounds-modules-3'],
  [
    RULES,
    '1 < size → result ≡ true',
    '0 < size → result ≡ true',
    '`known.args.size` = `1`, `known.args.self_loop` = `false`',
  ],
  [RULES, 'if id < count { count }', 'if id < count { id }', '`known.args.count ≤ known.if-id-limit.value`'],
  [RULES, '*available = false;', '', 'known.args.available.new false'],
  [
    RULES,
    'limit < start + width → result ≡ 0',
    'limit ≤ start + width → result ≡ 0',
    'where it asks for `known.if-width-limit.value ≡ 0`',
  ],
  [
    RULES,
    'if exact_hit { false } else { true }',
    'if exact_hit { true } else { false }',
    '`known.if-exact_hit.value ≡ false`',
  ],
  [RULES, '{ same_directory && same_names }', '{ same_directory }', '`known.args.same_names ≡ true`'],
  [model('Incremental'), '(drop removed (drop gap source))', '(drop gap source)', 'drop_left stale'],
  [
    model('Reach'),
    'Seen seeds r u × edge u v × (Seen',
    'Seen seeds r u × edge v u × (Seen',
    'has type `edge v u`',
  ],
  [
    model('Resolution'),
    'collect (probe absent xs) = collect xs',
    'collect (probe absent xs) = empty',
    'first_file (collect (probe absent xs))',
  ],
  [
    model('Stream'),
    'ordered (xs ∷ rest) = serial xs ++ ordered rest',
    'ordered (xs ∷ rest) = ordered rest ++ serial xs',
    '`ordered rest ++ serial xs`',
  ],
  [
    model('Reuse'),
    'disk = question ∷ asked (next (disk question)) disk',
    'disk = asked (next (disk question)) disk',
    'Same old new (asked (ask question next) old)',
  ],
];

function prove(crate) {
  const { status, stdout, stderr, error } = spawnSync(
    'bash',
    [path.join(__dirname, 'prove-graph.sh'), ...(crate ? [crate] : [])],
    {
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      env: { ...process.env, PROOF_SOURCES: sources, PROOF_WORK: path.join(sources, 'work') },
    },
  );
  if (error) throw error;
  return { accepted: status === 0, output: stdout + stderr };
}

function copy() {
  fs.rmSync(sources, { recursive: true, force: true });
  for (const file of [LINKER, RULES, 'verification'])
    fs.cpSync(path.join(root, file), path.join(sources, file), { recursive: true });
}

let failed = 0;
try {
  copy();
  const right = prove();
  if (!right.accepted) throw Error(`The unchanged files are refused:\n${right.output.slice(-4000)}`);
  console.log('accepted: the unchanged files');
  for (const [file, from, to, reason] of WRONG) {
    copy();
    const target = path.join(sources, file);
    const parts = fs.readFileSync(target, 'utf8').split(from);
    if (parts.length !== 2) throw Error(`${file} has ${parts.length - 1} times: ${from}`);
    fs.writeFileSync(target, parts.join(to));
    const { accepted, output } = prove(file === LINKER ? 'linker' : 'graph_rules');
    const wrong = `${path.basename(file)}: ${from} → ${to || 'nothing'}`;
    if (!accepted && output.includes(reason)) console.log(`refused: ${wrong}`);
    else {
      failed++;
      console.error(
        accepted
          ? `ACCEPTED: ${wrong}`
          : `Refused for another reason than ${reason}: ${wrong}\n${output.slice(-4000)}`,
      );
    }
    if (process.env.PROOF_SHOW) console.log(output.slice(-1500));
  }
} finally {
  fs.rmSync(sources, { recursive: true, force: true });
}
if (failed) process.exitCode = 1;
