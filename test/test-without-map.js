/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');

var root = path.join(__dirname, '..');

// Loads a fresh copy of the library, with or without a global Map.
function load(withMap) {
  Object.keys(require.cache).forEach(function (file) {
    if (file.indexOf(path.join(root, 'lib') + path.sep) === 0) {
      delete require.cache[file];
    }
  });
  var RealMap = global.Map;
  if (!withMap) global.Map = undefined;
  try {
    return require(path.join(root, 'lib', 'source-map-consumer.js'));
  } finally {
    global.Map = RealMap;
  }
}

// Runs every path that keeps a per-source cache or memo. Map stays undefined
// for the whole run when withMap is false.
function run(withMap) {
  var consumerModule = load(withMap);
  var RealMap = global.Map;
  if (!withMap) global.Map = undefined;
  try {
    var SourceMapConsumer = consumerModule.SourceMapConsumer;
    var SourceMapGenerator = require(
      path.join(root, 'lib', 'source-map-generator.js')
    ).SourceMapGenerator;
    var map = {
      version: 3,
      sourceRoot: 'http://x/src/',
      sources: ['a.js', 'b.js'],
      sourcesContent: ['A', null],
      names: ['n'],
      mappings: 'AAAAA,CCACA;AACA,EDAAA;ACCA',
    };
    var consumer = new SourceMapConsumer(map);
    var out = [];
    for (var n = 0; n < 20; n++) {
      out.push(
        consumer.generatedPositionFor({
          source: 'http://x/src/a.js',
          line: 1 + (n % 3),
          column: 0,
        })
      );
    }
    out.push(
      consumer.allGeneratedPositionsFor({
        source: 'http://x/src/b.js',
        line: 1,
      }),
      consumer.sourceContentFor('http://x/src/a.js'),
      SourceMapGenerator.fromSourceMap(consumer).toString()
    );
    var generator = new SourceMapGenerator({
      file: 'out.js',
      sourceRoot: 'http://x/app/',
    });
    for (var line = 1; line <= 3; line++) {
      generator.addMapping({
        generated: { line: line, column: 0 },
        original: { line: line, column: 0 },
        source: 'mid.js',
      });
    }
    generator.applySourceMap(consumer, 'mid.js', 'http://x/app/maps');
    out.push(generator.toString());
    return out;
  } finally {
    global.Map = RealMap;
  }
}

test('the library works without a global Map', () => {
  try {
    assert.deepStrictEqual(run(false), run(true));
  } finally {
    load(true);
  }
});
