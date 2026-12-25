'use strict';

// Times a cold start: loading the library and doing the first job.
//
//   node benchmarks/small-cold-worker.js <library file> [<case> <input file>]
//
// Without a case it times only the loading.
//
// How long the first job takes on its own depends on code that has nothing to
// do with the library: an extra module loaded before it, or one more line in
// the worker, moved it by up to 30 percentage points for the same two
// versions. So loading and the first job are one measurement, and this
// process loads nothing it can do without: the driver prepares the input.

const { readFileSync } = require('fs');

const [libFile, caseName, inputFile] = process.argv.slice(2);
const run = caseName && require('./small-jobs')[caseName];
const input = caseName && JSON.parse(readFileSync(inputFile, 'utf8'));
const now = process.hrtime.bigint;

const start = now();
const lib = require(libFile);
const result = run ? run(lib, input) : Object.keys(lib).join();
const elapsed = Number(now() - start);

process.stdout.write(
  JSON.stringify({
    timings: { [run ? 'cold start' : 'require']: elapsed },
    // Loaded only now, to keep it out of the measured process.
    checksum: require('./helpers').hashString(0, JSON.stringify(result)),
  }) + '\n'
);
