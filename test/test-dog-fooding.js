/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var util = require('./util');
var SourceMapConsumer = require('../lib/source-map-consumer').SourceMapConsumer;
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;

test('eating our own dog food', () => {
  var smg = new SourceMapGenerator({
    file: 'testing.js',
    sourceRoot: '/wu/tang',
  });

  smg.addMapping({
    source: 'gza.coffee',
    original: { line: 1, column: 0 },
    generated: { line: 2, column: 2 },
  });

  smg.addMapping({
    source: 'gza.coffee',
    original: { line: 2, column: 0 },
    generated: { line: 3, column: 2 },
  });

  smg.addMapping({
    source: 'gza.coffee',
    original: { line: 3, column: 0 },
    generated: { line: 4, column: 2 },
  });

  smg.addMapping({
    source: 'gza.coffee',
    original: { line: 4, column: 0 },
    generated: { line: 5, column: 2 },
  });

  smg.addMapping({
    source: 'gza.coffee',
    original: { line: 5, column: 10 },
    generated: { line: 6, column: 12 },
  });

  var smc = new SourceMapConsumer(smg.toString());

  // Exact
  util.assertMapping(
    2,
    2,
    '/wu/tang/gza.coffee',
    1,
    0,
    null,
    null,
    smc,
    assert
  );
  util.assertMapping(
    3,
    2,
    '/wu/tang/gza.coffee',
    2,
    0,
    null,
    null,
    smc,
    assert
  );
  util.assertMapping(
    4,
    2,
    '/wu/tang/gza.coffee',
    3,
    0,
    null,
    null,
    smc,
    assert
  );
  util.assertMapping(
    5,
    2,
    '/wu/tang/gza.coffee',
    4,
    0,
    null,
    null,
    smc,
    assert
  );
  util.assertMapping(
    6,
    12,
    '/wu/tang/gza.coffee',
    5,
    10,
    null,
    null,
    smc,
    assert
  );

  // Fuzzy

  // Generated to original with default (glb) bias.
  util.assertMapping(2, 0, null, null, null, null, null, smc, assert, true);
  util.assertMapping(
    2,
    9,
    '/wu/tang/gza.coffee',
    1,
    0,
    null,
    null,
    smc,
    assert,
    true
  );
  util.assertMapping(3, 0, null, null, null, null, null, smc, assert, true);
  util.assertMapping(
    3,
    9,
    '/wu/tang/gza.coffee',
    2,
    0,
    null,
    null,
    smc,
    assert,
    true
  );
  util.assertMapping(4, 0, null, null, null, null, null, smc, assert, true);
  util.assertMapping(
    4,
    9,
    '/wu/tang/gza.coffee',
    3,
    0,
    null,
    null,
    smc,
    assert,
    true
  );
  util.assertMapping(5, 0, null, null, null, null, null, smc, assert, true);
  util.assertMapping(
    5,
    9,
    '/wu/tang/gza.coffee',
    4,
    0,
    null,
    null,
    smc,
    assert,
    true
  );
  util.assertMapping(6, 0, null, null, null, null, null, smc, assert, true);
  util.assertMapping(6, 9, null, null, null, null, null, smc, assert, true);
  util.assertMapping(
    6,
    13,
    '/wu/tang/gza.coffee',
    5,
    10,
    null,
    null,
    smc,
    assert,
    true
  );

  // Generated to original with lub bias.
  util.assertMapping(
    2,
    0,
    '/wu/tang/gza.coffee',
    1,
    0,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    2,
    9,
    null,
    null,
    null,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    3,
    0,
    '/wu/tang/gza.coffee',
    2,
    0,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    3,
    9,
    null,
    null,
    null,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    4,
    0,
    '/wu/tang/gza.coffee',
    3,
    0,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    4,
    9,
    null,
    null,
    null,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    5,
    0,
    '/wu/tang/gza.coffee',
    4,
    0,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    5,
    9,
    null,
    null,
    null,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    6,
    0,
    '/wu/tang/gza.coffee',
    5,
    10,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    6,
    9,
    '/wu/tang/gza.coffee',
    5,
    10,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );
  util.assertMapping(
    6,
    13,
    null,
    null,
    null,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    true
  );

  // Original to generated with default (glb) bias
  util.assertMapping(
    2,
    2,
    '/wu/tang/gza.coffee',
    1,
    1,
    null,
    null,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    3,
    2,
    '/wu/tang/gza.coffee',
    2,
    3,
    null,
    null,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    4,
    2,
    '/wu/tang/gza.coffee',
    3,
    6,
    null,
    null,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    5,
    2,
    '/wu/tang/gza.coffee',
    4,
    9,
    null,
    null,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    5,
    2,
    '/wu/tang/gza.coffee',
    5,
    9,
    null,
    null,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    6,
    12,
    '/wu/tang/gza.coffee',
    6,
    19,
    null,
    null,
    smc,
    assert,
    null,
    true
  );

  // Original to generated with lub bias.
  util.assertMapping(
    3,
    2,
    '/wu/tang/gza.coffee',
    1,
    1,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    4,
    2,
    '/wu/tang/gza.coffee',
    2,
    3,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    5,
    2,
    '/wu/tang/gza.coffee',
    3,
    6,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    6,
    12,
    '/wu/tang/gza.coffee',
    4,
    9,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    6,
    12,
    '/wu/tang/gza.coffee',
    5,
    9,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
  util.assertMapping(
    null,
    null,
    '/wu/tang/gza.coffee',
    6,
    19,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    smc,
    assert,
    null,
    true
  );
});

test('mapping deltas from 2^30 up to 2^31 - 1 survive a round trip', () => {
  // `mappings` stores each value as a delta from the previous one, so this
  // map has deltas of 2^31 - 1, -(2^31 - 1) and 2^30. Original lines are
  // 1-based, so line 2^31 is stored as 2^31 - 1.
  var max = Math.pow(2, 31) - 1;
  var half = Math.pow(2, 30);
  var smg = new SourceMapGenerator();
  smg.addMapping({
    source: 'a.js',
    original: { line: max + 1, column: max },
    generated: { line: 1, column: max },
  });
  smg.addMapping({
    source: 'a.js',
    original: { line: 1, column: 0 },
    generated: { line: 2, column: 0 },
  });
  smg.addMapping({
    source: 'a.js',
    original: { line: half + 1, column: half },
    generated: { line: 2, column: half },
  });

  var consumer = new SourceMapConsumer(smg.toString());
  var mappings = [];
  consumer.eachMapping(function (m) {
    mappings.push([
      m.generatedLine,
      m.generatedColumn,
      m.originalLine,
      m.originalColumn,
    ]);
  });
  assert.deepEqual(mappings, [
    [1, max, max + 1, max],
    [2, 0, 1, 0],
    [2, half, half + 1, half],
  ]);

  assert.deepEqual(consumer.originalPositionFor({ line: 1, column: max }), {
    source: 'a.js',
    line: max + 1,
    column: max,
    name: null,
  });
  assert.deepEqual(
    consumer.originalPositionFor({ line: 2, column: half + 5 }),
    { source: 'a.js', line: half + 1, column: half, name: null }
  );
  assert.deepEqual(
    consumer.generatedPositionFor({
      source: 'a.js',
      line: max + 1,
      column: max,
    }),
    { line: 1, column: max, lastColumn: null }
  );
});
