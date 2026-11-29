/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var base64VLQ = require('../lib/base64-vlq');

test('normal encoding and decoding', () => {
  var result = {};
  for (var i = -255; i < 256; i++) {
    var str = base64VLQ.encode(i);
    base64VLQ.decode(str, 0, result);
    assert.equal(result.value, i);
    assert.equal(result.rest, str.length);
  }
});

test('specific encoded forms', () => {
  var vectors = [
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
    [Math.pow(2, 31) - 1, '+/////D'],
    [-(Math.pow(2, 31) - 1), '//////D'],
  ];
  var result = {};
  vectors.forEach(([value, encoded]) => {
    assert.equal(
      base64VLQ.encode(value),
      encoded,
      'encode(' + value + ') should be ' + encoded
    );
    base64VLQ.decode(encoded, 0, result);
    assert.equal(
      result.value,
      value,
      'decode(' + encoded + ') should be ' + value
    );
    assert.equal(result.rest, encoded.length);
  });
});

test('decode throws on truncated VLQ', () => {
  var result = {};
  // 'g' (32 = continuation bit only) advertises another digit but the
  // string ends, so decode should throw rather than read past the end.
  assert.throws(
    () => base64VLQ.decode('g', 0, result),
    /Expected more digits in base 64 VLQ value/
  );
});

test('decode throws on invalid base64 digit', () => {
  var result = {};
  // '!' is not a valid base64 character; base64.decode returns -1.
  assert.throws(() => base64VLQ.decode('!', 0, result), /Invalid base64 digit/);
});

test('wide-range encoding and decoding', () => {
  var result = {};
  var max = Math.pow(2, 29);
  var values = [
    -max,
    -max + 1,
    -1234567,
    -65536,
    -1024,
    -1,
    0,
    1,
    1024,
    65536,
    1234567,
    max - 1,
    max,
  ];
  values.forEach((i) => {
    var str = base64VLQ.encode(i);
    base64VLQ.decode(str, 0, result);
    assert.equal(result.value, i, 'roundtrip failed for ' + i);
    assert.equal(result.rest, str.length);
  });
});

test('encoding and decoding around 2^30 and 2^31', () => {
  var result = {};
  [
    Math.pow(2, 30) - 1,
    Math.pow(2, 30),
    Math.pow(2, 30) + 1,
    Math.pow(2, 31) - 2,
    Math.pow(2, 31) - 1,
  ].forEach((magnitude) => {
    [magnitude, -magnitude].forEach((value) => {
      var str = base64VLQ.encode(value);
      base64VLQ.decode(str, 0, result);
      assert.equal(result.value, value, 'roundtrip failed for ' + value);
      assert.equal(result.rest, str.length);
    });
  });
});

test('decoding a large value from the middle of a string', () => {
  // 0, 2^31 - 1, 1: decode reads from aIndex and stops after the value.
  var str = 'A' + '+/////D' + 'C';
  var result = {};
  base64VLQ.decode(str, 1, result);
  assert.equal(result.value, Math.pow(2, 31) - 1);
  assert.equal(result.rest, 8);
  base64VLQ.decode(str, result.rest, result);
  assert.equal(result.value, 1);
  assert.equal(result.rest, 9);
});
