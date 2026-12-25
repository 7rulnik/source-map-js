/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

// SourceMapGenerator and SourceMapConsumer have the base 64 VLQ code inlined,
// so these tests go through source maps.

var test = require('node:test');
var assert = require('node:assert/strict');
var SourceMapConsumer = require('../lib/source-map-consumer').SourceMapConsumer;
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;
var encodeVLQ = require('./util').encodeVLQ;

var MAX = Math.pow(2, 31) - 1;

// `value` as SourceMapGenerator writes it: as the difference between the
// original columns of two mappings, the last field of the second one.
function encode(value) {
  var generator = new SourceMapGenerator();
  [Math.max(0, -value), Math.max(0, value)].forEach(function (column, i) {
    generator.addMapping({
      generated: { line: i + 1, column: 0 },
      original: { line: 1, column: column },
      source: 'a.js',
    });
  });
  var second = generator.toJSON().mappings.split(';')[1];
  assert.equal(second.slice(0, 3), 'AAA');
  return second.slice(3);
}

// The value that SourceMapConsumer reads from `encoded`. The first original
// column is 2^31 - 1, so that a negative value leaves a valid column.
function decode(encoded) {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAA+/////D;AAA' + encoded,
  });
  return consumer.originalPositionFor({ line: 2, column: 0 }).column - MAX;
}

test('specific encoded forms', () => {
  [
    [0, 'A'],
    [1, 'C'],
    [-1, 'D'],
    [2, 'E'],
    [-2, 'F'],
    [16, 'gB'],
    [-16, 'hB'],
    // The "Int16 isn't being used" boundary check from jridgewell's codec.
    [32000, 'gw+B'],
    [33000, 'wugC'],
    [34000, 'gtiC'],
    [35000, 'wrkC'],
    // The spec's range ends at 2^31 - 1. From 2^30 on, all 32 bits are used.
    [Math.pow(2, 30), 'ggggggC'],
    [MAX, '+/////D'],
    [-MAX, '//////D'],
  ].forEach(([value, encoded]) => {
    assert.equal(encode(value), encoded, 'encoding ' + value);
    assert.equal(decode(encoded), value, 'decoding ' + encoded);
    assert.equal(encodeVLQ(value), encoded, 'encodeVLQ(' + value + ')');
  });
});

test('every value survives a round trip', () => {
  var values = [1234567, MAX - 1, MAX];
  for (var i = 0; i < 256; i++) values.push(i);
  // Around the values where the number of digits changes, and around 2^30.
  [9, 14, 19, 24, 29, 30].forEach((power) => {
    var value = Math.pow(2, power);
    values.push(value - 1, value, value + 1);
  });
  values.forEach((magnitude) => {
    [magnitude, magnitude === 0 ? 0 : -magnitude].forEach((value) => {
      assert.equal(encode(value), encodeVLQ(value), 'encoding ' + value);
      assert.equal(decode(encode(value)), value, 'decoding ' + value);
    });
  });
});

test('a character that is not a base 64 digit is rejected', () => {
  // ',' and ';' separate segments and lines.
  var digits = /[A-Za-z0-9+/,;]/;
  for (var code = 0; code < 300; code++) {
    var character = String.fromCharCode(code);
    if (digits.test(character)) continue;
    assert.throws(
      () => decode(character),
      { message: 'Invalid base64 digit: ' + character },
      'character code ' + code
    );
  }
});
