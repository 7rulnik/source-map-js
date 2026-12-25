'use strict';

// Runs one case from small-cases.js and prints the result as a JSON line:
//
//   node --expose-gc benchmarks/small-worker.js <lib> <fixture> <case> <time-ms> <warmup-ms>
//
// `timings` are nanoseconds per map: 300 maps after the first one in the
// process (`next 300`), and maps after <warmup-ms> of warm-up, measured for
// <time-ms> (`warm`). small-cold-worker.js times the first map.

const { CASES, entryPath, resultSize } = require('./small-cases');
const jobs = require('./small-jobs');
const { hashString } = require('./helpers');

// A whole number of times through each set of inputs, so every size counts
// the same.
const BATCH = 300;

const now = process.hrtime.bigint;
const ms = (n) => BigInt(Math.round(Number(n) * 1e6));

const [libPath, fixture, caseName, timeMs, warmupMs] = process.argv.slice(2);
const benchCase = CASES.find((c) => c.name === caseName);
if (!benchCase) throw new Error(`Unknown case ${caseName}`);

const inputs = benchCase.inputs(fixture);
if (BATCH % inputs.length) {
  throw new Error(`${BATCH} isn't a multiple of ${inputs.length} inputs`);
}
const run = jobs[caseName];
const lib = require(entryPath(libPath, benchCase));
// All of them stay in memory, as in a tool that writes its maps at the end.
const results = new Array(BATCH + 1);
let sink = 0;

// The first map, not timed. It's of the middle size.
results[0] = run(lib, inputs[inputs.length >> 1]);

const batchStart = now();
for (let i = 1; i <= BATCH; i++) {
  results[i] = run(lib, inputs[i % inputs.length]);
}
const batch = now() - batchStart;

// Hashed only now, so it can't warm anything up before the batch.
let checksum = 0;
for (const result of results) {
  checksum = hashString(checksum, JSON.stringify(result));
}
results.length = 0;

function pass() {
  for (let i = 0; i < inputs.length; i++) {
    sink = (sink + resultSize(run(lib, inputs[i]))) | 0;
  }
}

const warmupEnd = now() + ms(warmupMs);
do pass();
while (now() < warmupEnd);
if (global.gc) global.gc();

const budget = ms(timeMs);
let passes = 0;
let elapsed;
const warmStart = now();
do {
  pass();
  passes++;
  elapsed = now() - warmStart;
} while (elapsed < budget);

process.stdout.write(
  JSON.stringify({
    timings: {
      'next 300': Number(batch) / BATCH,
      warm: Number(elapsed) / (passes * inputs.length),
    },
    checksum,
    sink,
  }) + '\n'
);
