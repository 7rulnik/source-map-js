/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2012 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var execFileSync = require('node:child_process').execFileSync;
var path = require('node:path');
var sourceMap = require('../source-map');

// Runs code in a new process, where nothing is loaded yet, and returns what it
// prints as JSON.
function run(code, args) {
  var out = execFileSync(process.execPath, (args || []).concat('-e', code), {
    cwd: path.join(__dirname, '..'),
    encoding: 'utf8',
  });
  return JSON.parse(out);
}

test('that the api is properly exposed in the top level', () => {
  assert.equal(typeof sourceMap.SourceMapGenerator, 'function');
  assert.equal(typeof sourceMap.SourceMapConsumer, 'function');
  assert.equal(typeof sourceMap.SourceNode, 'function');
});

test('that the main entry loads only what most programs need', () => {
  var loaded = run(`
    var sourceMap = require('./source-map');
    var generator = new sourceMap.SourceMapGenerator({ file: 'out.js' });
    generator.addMapping({
      generated: { line: 1, column: 0 },
      original: { line: 1, column: 0 },
      source: 'in.js',
    });
    var consumer = new sourceMap.SourceMapConsumer(generator.toString());
    consumer.originalPositionFor({ line: 1, column: 0 });
    console.log(JSON.stringify(Object.keys(require.cache)));
  `).map((file) => path.basename(file));
  ['source-node.js', 'binary-search.js', 'quick-sort.js'].forEach((file) => {
    assert.ok(!loaded.includes(file), `${file} is loaded`);
  });
});

test('that SourceNode looks like the other exports', () => {
  var result = run(`
    var sourceMap = require('./source-map');
    var keys = Object.keys(sourceMap);
    var SourceNode = require('./lib/source-node').SourceNode;
    var same = sourceMap.SourceNode === SourceNode;
    console.log(JSON.stringify({
      keys: keys,
      same: same,
      descriptor: Object.getOwnPropertyDescriptor(sourceMap, 'SourceNode'),
      sameInCopy: Object.assign({}, sourceMap).SourceNode === SourceNode,
    }));
  `);
  assert.deepEqual(result, {
    keys: ['SourceMapGenerator', 'SourceMapConsumer', 'SourceNode'],
    same: true,
    // JSON leaves out the value, a function.
    descriptor: { writable: true, enumerable: true, configurable: true },
    sameInCopy: true,
  });
});

test('that SourceNode can be replaced before and after it is loaded', () => {
  ['', 'sourceMap.SourceNode;'].forEach((before) => {
    var result = run(`
      var sourceMap = require('./source-map');
      ${before}
      sourceMap.SourceNode = 'replaced';
      console.log(JSON.stringify(sourceMap.SourceNode));
    `);
    assert.equal(result, 'replaced');
  });
});

test('that all exports can be imported by name', () => {
  var result = run(
    `
    import { SourceMapGenerator, SourceMapConsumer, SourceNode } from './source-map.js';
    import sourceMap from './source-map.js';
    console.log(JSON.stringify([
      SourceMapGenerator === sourceMap.SourceMapGenerator,
      SourceMapConsumer === sourceMap.SourceMapConsumer,
      SourceNode === sourceMap.SourceNode && typeof SourceNode === 'function',
    ]));
  `,
    ['--input-type=module']
  );
  assert.deepEqual(result, [true, true, true]);
});
