#!/usr/bin/env node
'use strict';

// Before/after: does a change make source-map-js faster or slower?
//
//   node benchmarks/before-after.js [--base <ref>] [--head <ref>] [options]
//
// Compares two copies of the library (by default the working tree against
// origin/main) on every case × fixture. Every measurement is its own process
// (benchmarks/worker.js). Each case × fixture gets --runs pairs of processes,
// base and head back to back, alternating which one goes first; one round
// covers every case × fixture before the next starts, so slow drift (heat,
// background load) lands on both sides alike. The result is the median of the
// per-pair speed ratios with a 95% confidence interval (benchmarks/stats.js).
// Run with --base HEAD on a clean tree to see the noise floor: every change
// in that run is noise.
//
// With --small it runs the cases for small maps and cold starts instead
// (benchmarks/small-cases.js). Each case gets two kinds of processes, one for
// the cold start and one for the maps after it, and every timing they report
// gets a row of its own.

const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parseArgs } = require('util');
const cases = require('./cases');
const { FIXTURES, ensureFixtures } = require('./fixtures');
const smallCases = require('./small-cases');
const {
  runWorker,
  pick,
  formatTime,
  formatDuration,
  onBattery,
  machine,
  progress,
  printTable,
} = require('./runner');
const { medianWithCI, minValuesForCI } = require('./stats');

// A suite's `workers` are the kinds of processes that measure a case: `args`
// is what the script gets, and `runs` says which cases it's for (all of them
// by default).
//
// A row is marked faster/slower only when its 95% CI excludes 0 and the change
// is at least `minChange`. Each row has a 2–5% chance of a CI that excludes 0
// by luck, so a run would often mark one. In an A/A run, the big maps stayed
// within ±1.5% and the small ones within ±2%.
const BIG = {
  cases: cases.CASES,
  fixtures: Object.keys(FIXTURES),
  defaults: {
    fixtures: ['react.js.map', 'amp.js.map'],
    runs: 10,
    time: 500,
    warmup: 200,
  },
  workers: [
    {
      script: 'worker.js',
      args: (side, fixture, { name }) => [
        'cases',
        side.lib,
        fixture,
        name,
        String(time),
        String(warmup),
      ],
    },
  ],
  minChange: () => 0.01,
};
// A cold measurement can't be repeated within its process, so it takes more
// processes. They're short.
//
// The change of a cold start also depends on how it's measured: for the same
// two versions it moved by 3–11 percentage points between four variants of the
// worker. The CI can't show that, so only big changes are marked.
const SMALL = {
  cases: smallCases.CASES,
  fixtures: smallCases.FIXTURES,
  defaults: { fixtures: smallCases.FIXTURES, runs: 30, time: 50, warmup: 50 },
  workers: [
    {
      script: 'small-cold-worker.js',
      args: (side, fixture, benchCase) => [
        smallCases.entryPath(side.lib, benchCase),
        ...(benchCase.inputs
          ? [benchCase.name, coldInput(fixture, benchCase)]
          : []),
      ],
    },
    {
      script: 'small-worker.js',
      args: (side, fixture, { name }) => [
        side.lib,
        fixture,
        name,
        String(time),
        String(warmup),
      ],
      runs: (benchCase) => Boolean(benchCase.inputs),
    },
  ],
  minChange: (timing) => (timing === 'cold start' ? 0.1 : 0.02),
};

const { values: opts } = parseArgs({
  options: {
    base: { type: 'string', default: 'origin/main' },
    head: { type: 'string' },
    small: { type: 'boolean', default: false },
    fixtures: { type: 'string' },
    cases: { type: 'string', default: 'all' },
    runs: { type: 'string' },
    time: { type: 'string' },
    warmup: { type: 'string' },
    json: { type: 'string' },
    list: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

const suite = opts.small ? SMALL : BIG;
const { defaults, minChange } = suite;

if (opts.help) {
  console.log(`Usage: node benchmarks/before-after.js [options]

  --base <ref>       baseline commit (default: origin/main)
  --head <ref>       candidate commit (default: the working tree)
  --small            small maps and cold starts instead of big maps
  --fixtures <list>  comma-separated, or "all" (default: ${defaults.fixtures.join(',')})
  --cases <list>     comma-separated, or "all" (default: all)
  --runs <n>         process pairs per case × fixture (default: ${defaults.runs})
  --time <ms>        measuring time per process (default: ${defaults.time})
  --warmup <ms>      warm-up time per process (default: ${defaults.warmup})
  --json <file>      also write every measurement to <file>
  --list             list the fixtures and cases

The defaults are those of ${opts.small ? 'the --small suite' : 'the main suite; add --small to see the others'}.`);
  process.exit(0);
}

if (opts.list) {
  console.log('Fixtures:');
  for (const name of suite.fixtures) {
    console.log(
      `  ${name}${defaults.fixtures.includes(name) ? ' (default)' : ''}`
    );
  }
  console.log('\nCases:');
  for (const c of suite.cases) {
    console.log(`  ${c.name.padEnd(16)} ${c.description}`);
  }
  process.exit(0);
}

const fixtures = pick(
  opts.fixtures ?? defaults.fixtures.join(),
  suite.fixtures,
  'fixture'
);
const caseNames = pick(
  opts.cases,
  suite.cases.map((c) => c.name),
  'case'
);
const runs = Number(opts.runs ?? defaults.runs);
const time = Number(opts.time ?? defaults.time);
const warmup = Number(opts.warmup ?? defaults.warmup);
if (!(Number.isInteger(runs) && runs >= 1)) {
  console.error('--runs must be a positive whole number');
  process.exit(1);
}
if (runs < minValuesForCI()) {
  console.error(
    `Warning: a 95% confidence interval needs at least ${minValuesForCI()} runs.`
  );
}

// --- Copies of the library under test --------------------------------------

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: __dirname,
  encoding: 'utf8',
}).trim();
// Run from the top level, so pathspecs like `lib` mean the library.
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const tempDirs = [];

function cleanup() {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
}
process.on('exit', cleanup);
process.on('SIGINT', () => process.exit(130));

// Copies source-map.js and lib/ (from the working tree when `ref` is
// undefined) into a temp dir, so both sides load from the same kind of path
// and editing the working tree mid-run changes nothing.
function snapshot(ref) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smjs-bench-'));
  tempDirs.push(dir);
  if (ref === undefined) {
    fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), {
      recursive: true,
    });
    fs.copyFileSync(
      path.join(root, 'source-map.js'),
      path.join(dir, 'source-map.js')
    );
    const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
    const sha = git('rev-parse', 'HEAD');
    const dirty = git('status', '--porcelain', '--', 'source-map.js', 'lib');
    return {
      lib: path.join(dir, 'source-map.js'),
      sha,
      dirty: Boolean(dirty),
      label: `working tree (${branch} @ ${sha.slice(0, 10)}${dirty ? ' + uncommitted changes' : ''})`,
    };
  }
  let sha;
  try {
    sha = git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
  } catch {
    console.error(`Unknown ref: ${ref}`);
    process.exit(1);
  }
  execSync(`git archive ${sha} source-map.js lib | tar -x -C "${dir}"`, {
    cwd: root,
  });
  return {
    lib: path.join(dir, 'source-map.js'),
    sha,
    dirty: false,
    label: `${ref} @ ${sha.slice(0, 10)}`,
  };
}

// --- Measuring --------------------------------------------------------------

// The file with the input for a cold start: the middle one by size. The driver
// writes it, so the measured process has only JSON to parse.
const coldInputs = new Map();
function coldInput(fixture, benchCase) {
  const key = `${fixture} ${benchCase.name}`;
  if (!coldInputs.has(key)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smjs-bench-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'input.json');
    const inputs = benchCase.inputs(fixture);
    fs.writeFileSync(file, JSON.stringify(inputs[inputs.length >> 1]));
    coldInputs.set(key, file);
  }
  return coldInputs.get(key);
}

// Returns { timings, checksum }. A main suite process has one timing.
function measure(side, { fixture, benchCase, worker }) {
  const result = runWorker(
    worker.script,
    worker.args(side, fixture, benchCase),
    `${fixture} ${benchCase.name} on ${side.label}`
  );
  return {
    timings: result.timings || { '': result.ns },
    checksum: result.checksum,
  };
}

const percent = (ratio) =>
  `${ratio >= 1 ? '+' : ''}${((ratio - 1) * 100).toFixed(1)}%`;

async function main() {
  if (!opts.small) await ensureFixtures(fixtures);

  const base = snapshot(opts.base);
  const head = snapshot(opts.head);
  const sameCode = base.sha === head.sha && !base.dirty && !head.dirty;

  const cells = [];
  for (const fixture of fixtures) {
    for (const caseName of caseNames) {
      const benchCase = suite.cases.find((c) => c.name === caseName);
      if (benchCase.fixtures && !benchCase.fixtures.includes(fixture)) continue;
      for (const worker of suite.workers) {
        if (worker.runs && !worker.runs(benchCase)) continue;
        cells.push({
          fixture,
          case: caseName,
          benchCase,
          worker,
          // Timing name → its value in each round, for both sides.
          timings: {},
          checksums: { base: new Set(), head: new Set() },
        });
      }
    }
  }
  if (cells.length === 0) {
    console.error('None of these cases run on these fixtures.');
    process.exit(1);
  }

  const loadBefore = os.loadavg()[0];
  console.log(`base: ${base.label}`);
  console.log(`head: ${head.label}`);
  const { node, cpu } = machine();
  console.log(
    `node ${node} · ${cpu} · ${runs} pairs × ${cells.length} cells = ${runs * cells.length * 2} processes`
  );
  if (sameCode) {
    console.log(
      'Base and head are the same code: every "faster"/"slower" below is a false positive.'
    );
  }
  if (onBattery()) {
    console.log('Warning: running on battery power.');
  }
  console.log('');

  const status = progress(runs * cells.length * 2, cells.length * 2);

  for (let round = 0; round < runs; round++) {
    for (const cell of cells) {
      const order = round % 2 === 0 ? ['base', 'head'] : ['head', 'base'];
      const result = {};
      for (const sideName of order) {
        status.start(`${cell.fixture} ${cell.case} ${sideName}`);
        const side = sideName === 'base' ? base : head;
        result[sideName] = measure(side, cell);
        status.done();
      }
      for (const [name, base] of Object.entries(result.base.timings)) {
        const timing = (cell.timings[name] ??= { base: [], head: [] });
        timing.base.push(base);
        timing.head.push(result.head.timings[name]);
      }
      cell.checksums.base.add(result.base.checksum);
      cell.checksums.head.add(result.head.checksum);
    }
  }
  const duration = status.finish();

  // --- Report ---------------------------------------------------------------

  const rows = [];
  const notes = [];
  let fixture;
  for (const cell of cells) {
    if (cell.fixture !== fixture) {
      fixture = cell.fixture;
      rows.push([fixture, 'base', 'head', 'change', '95% CI', '']);
    }
    let mark = '';
    const { checksums } = cell;
    if (checksums.base.size > 1 || checksums.head.size > 1) {
      mark = ' (!)';
      notes.push(
        `${cell.fixture} ${cell.case}: results vary between processes on the same side.`
      );
    } else if ([...checksums.base][0] !== [...checksums.head][0]) {
      mark = ' (!)';
      notes.push(
        `${cell.fixture} ${cell.case}: base and head return different results.`
      );
    }
    for (const [name, { base, head }] of Object.entries(cell.timings)) {
      const ratio = medianWithCI(base.map((ns, i) => ns / head[i]));
      const ci =
        ratio.low === undefined
          ? 'n/a'
          : `[${percent(ratio.low)}, ${percent(ratio.high)}]`;
      const min = minChange(name);
      let verdict = '';
      if (ratio.low > 1 && ratio.median >= 1 + min) verdict = 'faster';
      if (ratio.high < 1 && ratio.median <= 1 - min) verdict = 'slower';
      rows.push([
        `  ${cell.case}${name && `, ${name}`}`,
        formatTime(medianWithCI(base).median),
        formatTime(medianWithCI(head).median),
        percent(ratio.median),
        ci,
        (verdict + mark).trim(),
      ]);
    }
  }

  printTable(rows, [0, 5]);
  console.log('');
  console.log(
    `change: head speed vs base, + is faster. Marked faster/slower when the 95% CI excludes 0 and the change is at least ${minChange() * 100}%${opts.small ? ` (${minChange('cold start') * 100}% for cold starts)` : ''}.`
  );
  for (const note of notes) console.log(`(!) ${note}`);
  console.log(
    `${formatDuration(duration)} · load average ${loadBefore.toFixed(2)} → ${os.loadavg()[0].toFixed(2)}`
  );

  if (opts.json) {
    fs.writeFileSync(
      opts.json,
      JSON.stringify(
        {
          base: base.label,
          head: head.label,
          node,
          cpu,
          runs,
          time,
          warmup,
          cells: cells.flatMap((c) =>
            Object.entries(c.timings).map(([name, { base, head }]) => ({
              fixture: c.fixture,
              case: c.case,
              ...(name && { timing: name }),
              base,
              head,
              checksums: {
                base: [...c.checksums.base],
                head: [...c.checksums.head],
              },
            }))
          ),
        },
        null,
        2
      ) + '\n'
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
