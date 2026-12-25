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
var IndexedSourceMapConsumer =
  require('../lib/source-map-consumer').IndexedSourceMapConsumer;
var BasicSourceMapConsumer =
  require('../lib/source-map-consumer').BasicSourceMapConsumer;
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;
var SourceNode = require('../lib/source-node').SourceNode;
var encodeVLQ = require('./util').encodeVLQ;

// Encode a single generated line whose segments have the given generated
// columns, in the given (possibly unsorted) order. Segments carry no source.
function makeUnsortedSingleLineMappings(gens) {
  var out = '';
  var prev = 0;
  for (var i = 0; i < gens.length; i++) {
    if (i > 0) out += ',';
    out += encodeVLQ(gens[i] - prev);
    prev = gens[i];
  }
  return out;
}

function unsortedSegmentMap(generatedColumns) {
  return {
    version: 3,
    sources: [],
    names: [],
    mappings: makeUnsortedSingleLineMappings(generatedColumns),
  };
}

function sortedColumns(consumer) {
  var cols = [];
  consumer.eachMapping(function (m) {
    cols.push(m.generatedColumn);
  });
  return cols;
}

test('that we can instantiate with a string or an object', () => {
  assert.doesNotThrow(function () {
    var map = new SourceMapConsumer(util.testMap);
  });
  assert.doesNotThrow(function () {
    var map = new SourceMapConsumer(JSON.stringify(util.testMap));
  });
});

test('that the object returned from new SourceMapConsumer inherits from SourceMapConsumer', () => {
  assert.ok(new SourceMapConsumer(util.testMap) instanceof SourceMapConsumer);
});

test('that a BasicSourceMapConsumer is returned for sourcemaps without sections', () => {
  assert.ok(
    new SourceMapConsumer(util.testMap) instanceof BasicSourceMapConsumer
  );
});

test('that an IndexedSourceMapConsumer is returned for sourcemaps with sections', () => {
  assert.ok(
    new SourceMapConsumer(util.indexedTestMap) instanceof
      IndexedSourceMapConsumer
  );
});

test('that the `sources` field has the original sources', () => {
  var map;
  var sources;

  map = new SourceMapConsumer(util.testMap);
  sources = map.sources;
  assert.equal(sources[0], '/the/root/one.js');
  assert.equal(sources[1], '/the/root/two.js');
  assert.equal(sources.length, 2);

  map = new SourceMapConsumer(util.indexedTestMap);
  sources = map.sources;
  assert.equal(sources[0], '/the/root/one.js');
  assert.equal(sources[1], '/the/root/two.js');
  assert.equal(sources.length, 2);

  map = new SourceMapConsumer(util.indexedTestMapDifferentSourceRoots);
  sources = map.sources;
  assert.equal(sources[0], '/the/root/one.js');
  assert.equal(sources[1], '/different/root/two.js');
  assert.equal(sources.length, 2);

  map = new SourceMapConsumer(util.testMapNoSourceRoot);
  sources = map.sources;
  assert.equal(sources[0], 'one.js');
  assert.equal(sources[1], 'two.js');
  assert.equal(sources.length, 2);

  map = new SourceMapConsumer(util.testMapEmptySourceRoot);
  sources = map.sources;
  assert.equal(sources[0], 'one.js');
  assert.equal(sources[1], 'two.js');
  assert.equal(sources.length, 2);
});

test("that the source root is reflected in a mapping's source field", () => {
  var map;
  var mapping;

  map = new SourceMapConsumer(util.testMap);

  mapping = map.originalPositionFor({
    line: 2,
    column: 1,
  });
  assert.equal(mapping.source, '/the/root/two.js');

  mapping = map.originalPositionFor({
    line: 1,
    column: 1,
  });
  assert.equal(mapping.source, '/the/root/one.js');

  map = new SourceMapConsumer(util.testMapNoSourceRoot);

  mapping = map.originalPositionFor({
    line: 2,
    column: 1,
  });
  assert.equal(mapping.source, 'two.js');

  mapping = map.originalPositionFor({
    line: 1,
    column: 1,
  });
  assert.equal(mapping.source, 'one.js');

  map = new SourceMapConsumer(util.testMapEmptySourceRoot);

  mapping = map.originalPositionFor({
    line: 2,
    column: 1,
  });
  assert.equal(mapping.source, 'two.js');

  mapping = map.originalPositionFor({
    line: 1,
    column: 1,
  });
  assert.equal(mapping.source, 'one.js');
});

test('mapping tokens back exactly', () => {
  var map = new SourceMapConsumer(util.testMap);

  util.assertMapping(1, 1, '/the/root/one.js', 1, 1, null, null, map, assert);
  util.assertMapping(1, 5, '/the/root/one.js', 1, 5, null, null, map, assert);
  util.assertMapping(1, 9, '/the/root/one.js', 1, 11, null, null, map, assert);
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    21,
    'bar',
    null,
    map,
    assert
  );
  util.assertMapping(1, 21, '/the/root/one.js', 2, 3, null, null, map, assert);
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    10,
    'baz',
    null,
    map,
    assert
  );
  util.assertMapping(
    1,
    32,
    '/the/root/one.js',
    2,
    14,
    'bar',
    null,
    map,
    assert
  );

  util.assertMapping(2, 1, '/the/root/two.js', 1, 1, null, null, map, assert);
  util.assertMapping(2, 5, '/the/root/two.js', 1, 5, null, null, map, assert);
  util.assertMapping(2, 9, '/the/root/two.js', 1, 11, null, null, map, assert);
  util.assertMapping(2, 18, '/the/root/two.js', 1, 21, 'n', null, map, assert);
  util.assertMapping(2, 21, '/the/root/two.js', 2, 3, null, null, map, assert);
  util.assertMapping(2, 28, '/the/root/two.js', 2, 10, 'n', null, map, assert);
});

test('mapping tokens back exactly in indexed source map', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);

  util.assertMapping(1, 1, '/the/root/one.js', 1, 1, null, null, map, assert);
  util.assertMapping(1, 5, '/the/root/one.js', 1, 5, null, null, map, assert);
  util.assertMapping(1, 9, '/the/root/one.js', 1, 11, null, null, map, assert);
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    21,
    'bar',
    null,
    map,
    assert
  );
  util.assertMapping(1, 21, '/the/root/one.js', 2, 3, null, null, map, assert);
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    10,
    'baz',
    null,
    map,
    assert
  );
  util.assertMapping(
    1,
    32,
    '/the/root/one.js',
    2,
    14,
    'bar',
    null,
    map,
    assert
  );

  util.assertMapping(2, 1, '/the/root/two.js', 1, 1, null, null, map, assert);
  util.assertMapping(2, 5, '/the/root/two.js', 1, 5, null, null, map, assert);
  util.assertMapping(2, 9, '/the/root/two.js', 1, 11, null, null, map, assert);
  util.assertMapping(2, 18, '/the/root/two.js', 1, 21, 'n', null, map, assert);
  util.assertMapping(2, 21, '/the/root/two.js', 2, 3, null, null, map, assert);
  util.assertMapping(2, 28, '/the/root/two.js', 2, 10, 'n', null, map, assert);
});

// https://github.com/7rulnik/source-map-js/issues/82
test('originalPositionFor at the exact start of a section in an indexed source map', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: 'AAAA,EAAE',
        },
      },
      {
        offset: { line: 1, column: 4 },
        map: { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
      },
    ],
  });

  function original(line, column) {
    var pos = map.originalPositionFor({ line: line, column: column });
    return [pos.source, pos.line, pos.column];
  }

  // The first column of each section.
  assert.deepStrictEqual(original(1, 0), ['a.js', 1, 0]);
  assert.deepStrictEqual(original(2, 4), ['b.js', 1, 0]);
  // Other columns, which already worked.
  assert.deepStrictEqual(original(1, 2), ['a.js', 1, 2]);
  assert.deepStrictEqual(original(2, 5), ['b.js', 1, 0]);
  // Before the second section starts on its line: nothing is mapped there.
  assert.deepStrictEqual(original(2, 3), [null, null, null]);
});

test('a section column offset only applies to the first line of the section', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' },
      },
      {
        // b.js 1:0 at the section's 1:0, b.js 2:0 at the section's 2:0.
        offset: { line: 1, column: 4 },
        map: {
          version: 3,
          sources: ['b.js'],
          names: [],
          mappings: 'AAAA;AACA',
        },
      },
    ],
  });

  var mappings = [];
  map.eachMapping(function (m) {
    if (m.source === 'b.js') {
      mappings.push([m.generatedLine, m.generatedColumn, m.originalLine]);
    }
  });
  assert.deepStrictEqual(mappings, [
    [2, 4, 1],
    [3, 0, 2],
  ]);

  assert.deepStrictEqual(
    map.generatedPositionFor({ source: 'b.js', line: 1, column: 0 }),
    { line: 2, column: 4, lastColumn: null }
  );
  assert.deepStrictEqual(
    map.generatedPositionFor({ source: 'b.js', line: 2, column: 0 }),
    { line: 3, column: 0, lastColumn: null }
  );

  // originalPositionFor already applied the offset to the right line.
  assert.strictEqual(map.originalPositionFor({ line: 2, column: 4 }).line, 1);
  assert.strictEqual(map.originalPositionFor({ line: 3, column: 0 }).line, 2);
});

test('mapping tokens fuzzy', () => {
  var map = new SourceMapConsumer(util.testMap);

  // Finding original positions with default (glb) bias.
  util.assertMapping(
    1,
    20,
    '/the/root/one.js',
    1,
    21,
    'bar',
    null,
    map,
    assert,
    true
  );
  util.assertMapping(
    1,
    30,
    '/the/root/one.js',
    2,
    10,
    'baz',
    null,
    map,
    assert,
    true
  );
  util.assertMapping(
    2,
    12,
    '/the/root/two.js',
    1,
    11,
    null,
    null,
    map,
    assert,
    true
  );

  // Finding original positions with lub bias.
  util.assertMapping(
    1,
    16,
    '/the/root/one.js',
    1,
    21,
    'bar',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );
  util.assertMapping(
    1,
    26,
    '/the/root/one.js',
    2,
    10,
    'baz',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );
  util.assertMapping(
    2,
    6,
    '/the/root/two.js',
    1,
    11,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );

  // Finding generated positions with default (glb) bias.
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    22,
    'bar',
    null,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    13,
    'baz',
    null,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    2,
    9,
    '/the/root/two.js',
    1,
    16,
    null,
    null,
    map,
    assert,
    null,
    true
  );

  // Finding generated positions with lub bias.
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    20,
    'bar',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    7,
    'baz',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    2,
    9,
    '/the/root/two.js',
    1,
    6,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
});

test('mapping tokens fuzzy in indexed source map', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);

  // Finding original positions with default (glb) bias.
  util.assertMapping(
    1,
    20,
    '/the/root/one.js',
    1,
    21,
    'bar',
    null,
    map,
    assert,
    true
  );
  util.assertMapping(
    1,
    30,
    '/the/root/one.js',
    2,
    10,
    'baz',
    null,
    map,
    assert,
    true
  );
  util.assertMapping(
    2,
    12,
    '/the/root/two.js',
    1,
    11,
    null,
    null,
    map,
    assert,
    true
  );

  // Finding original positions with lub bias.
  util.assertMapping(
    1,
    16,
    '/the/root/one.js',
    1,
    21,
    'bar',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );
  util.assertMapping(
    1,
    26,
    '/the/root/one.js',
    2,
    10,
    'baz',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );
  util.assertMapping(
    2,
    6,
    '/the/root/two.js',
    1,
    11,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    true
  );

  // Finding generated positions with default (glb) bias.
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    22,
    'bar',
    null,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    13,
    'baz',
    null,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    2,
    9,
    '/the/root/two.js',
    1,
    16,
    null,
    null,
    map,
    assert,
    null,
    true
  );

  // Finding generated positions with lub bias.
  util.assertMapping(
    1,
    18,
    '/the/root/one.js',
    1,
    20,
    'bar',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    1,
    28,
    '/the/root/one.js',
    2,
    7,
    'baz',
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
  util.assertMapping(
    2,
    9,
    '/the/root/two.js',
    1,
    6,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
});

test('mappings and end of lines', () => {
  var smg = new SourceMapGenerator({
    file: 'foo.js',
  });
  smg.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 1 },
    source: 'bar.js',
  });
  smg.addMapping({
    original: { line: 2, column: 2 },
    generated: { line: 2, column: 2 },
    source: 'bar.js',
  });
  smg.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 1 },
    source: 'baz.js',
  });

  var map = SourceMapConsumer.fromSourceMap(smg);

  // When finding original positions, mappings end at the end of the line.
  util.assertMapping(2, 1, null, null, null, null, null, map, assert, true);

  // When finding generated positions, mappings do not end at the end of the line.
  util.assertMapping(1, 1, 'bar.js', 2, 1, null, null, map, assert, null, true);

  // When finding generated positions with, mappings end at the end of the source.
  util.assertMapping(
    null,
    null,
    'bar.js',
    3,
    1,
    null,
    SourceMapConsumer.LEAST_UPPER_BOUND,
    map,
    assert,
    null,
    true
  );
});

test("creating source map consumers with )]}' prefix", () => {
  assert.doesNotThrow(function () {
    var map = new SourceMapConsumer(")]}'\n" + JSON.stringify(util.testMap));
  });
});

test('eachMapping', () => {
  var map;

  map = new SourceMapConsumer(util.testMap);
  var previousLine = -Infinity;
  var previousColumn = -Infinity;
  map.eachMapping(function (mapping) {
    assert.ok(mapping.generatedLine >= previousLine);

    assert.ok(
      mapping.source === '/the/root/one.js' ||
        mapping.source === '/the/root/two.js'
    );

    if (mapping.generatedLine === previousLine) {
      assert.ok(mapping.generatedColumn >= previousColumn);
      previousColumn = mapping.generatedColumn;
    } else {
      previousLine = mapping.generatedLine;
      previousColumn = -Infinity;
    }
  });

  map = new SourceMapConsumer(util.testMapNoSourceRoot);
  map.eachMapping(function (mapping) {
    assert.ok(mapping.source === 'one.js' || mapping.source === 'two.js');
  });

  map = new SourceMapConsumer(util.testMapEmptySourceRoot);
  map.eachMapping(function (mapping) {
    assert.ok(mapping.source === 'one.js' || mapping.source === 'two.js');
  });
});

test('eachMapping for indexed source maps', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);
  var previousLine = -Infinity;
  var previousColumn = -Infinity;
  map.eachMapping(function (mapping) {
    assert.ok(mapping.generatedLine >= previousLine);

    if (mapping.source) {
      assert.equal(mapping.source.indexOf(util.testMap.sourceRoot), 0);
    }

    if (mapping.generatedLine === previousLine) {
      assert.ok(mapping.generatedColumn >= previousColumn);
      previousColumn = mapping.generatedColumn;
    } else {
      previousLine = mapping.generatedLine;
      previousColumn = -Infinity;
    }
  });
});

// Every mapping as
// [generatedLine, generatedColumn, source, originalLine, originalColumn, name].
function mappingsOf(map, order) {
  var mappings = [];
  new SourceMapConsumer(map).eachMapping(
    function (m) {
      mappings.push([
        m.generatedLine,
        m.generatedColumn,
        m.source,
        m.originalLine,
        m.originalColumn,
        m.name,
      ]);
    },
    null,
    order
  );
  return mappings;
}

function inOneSection(map) {
  return {
    version: 3,
    sections: [{ offset: { line: 0, column: 0 }, map: map }],
  };
}

// IndexedSourceMapConsumer#eachMapping() used to drop the name of every
// mapping that uses the first entry of a section's `names`: it checked
// `if (mapping.name)`, and that index is 0. originalPositionFor() asks the
// section's own consumer, so it always had the name.
test('eachMapping on an indexed source map keeps names at index 0', () => {
  var map = {
    version: 3,
    sources: ['a.js'],
    names: ['first', 'second'],
    mappings: 'AAAAA,CAAAC',
  };
  var expected = [
    [1, 0, 'a.js', 1, 0, 'first'],
    [1, 1, 'a.js', 1, 0, 'second'],
  ];
  assert.deepStrictEqual(mappingsOf(map), expected);
  assert.deepStrictEqual(mappingsOf(inOneSection(map)), expected);
  assert.deepStrictEqual(mappingsOf(inOneSection(inOneSection(map))), expected);

  var names = [];
  new SourceMapConsumer(inOneSection(map)).eachMapping(
    function (m) {
      names.push(m.name);
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
  assert.deepStrictEqual(names, ['first', 'second']);
});

// The name index 0 used to be skipped because it's falsy, so an indexed map
// whose sections have no names never threw for it.
test('eachMapping on an indexed source map gives no name for a name index outside `names`', () => {
  [
    { names: [], mappings: 'AAAAA' },
    { mappings: 'AAAAA' },
    { names: ['n'], mappings: 'AAAAC' },
    { names: ['n'], mappings: 'AAAAD' },
  ].forEach(function (fields) {
    var map = Object.assign({ version: 3, sources: ['a.js'] }, fields);
    assert.deepStrictEqual(mappingsOf(inOneSection(map)), [
      [1, 0, 'a.js', 1, 0, null],
    ]);
  });
});

test('eachMapping on an indexed source map with repeated names', () => {
  var map = {
    version: 3,
    sources: ['a.js'],
    names: ['n', 'n', 'last'],
    mappings: 'AAAAE',
  };
  assert.deepStrictEqual(mappingsOf(inOneSection(map)), [
    [1, 0, 'a.js', 1, 0, 'last'],
  ]);
});

test('SourceNode.fromStringWithSourceMap keeps names at index 0 of an indexed source map', () => {
  var map = inOneSection({
    version: 3,
    sources: ['a.js'],
    sourcesContent: ['x'],
    names: ['first'],
    mappings: 'AAAAA',
  });
  var node = SourceNode.fromStringWithSourceMap(
    'x',
    new SourceMapConsumer(map)
  );
  var names = [];
  node.walk(function (chunk, original) {
    names.push(original.name);
  });
  assert.deepStrictEqual(names, ['first']);
});

// IndexedSourceMapConsumer#eachMapping() used to give a mapping without a
// source (a segment with only a generated column) the source ".":
// ArraySet#at(null) returned undefined, because null >= 0, and
// util.computeSourceURL() turned that into ".".
// SourceMapGenerator.fromSourceMap() then threw on the mapping: it had a
// source but no original line and column.
test('eachMapping on an indexed source map gives a mapping without a source a null source', () => {
  var map = {
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'A,CAAA',
  };
  var expected = [
    [1, 0, null, null, null, null],
    [1, 1, 'a.js', 1, 0, null],
  ];
  assert.deepStrictEqual(mappingsOf(map), expected);
  assert.deepStrictEqual(mappingsOf(inOneSection(map)), expected);
  assert.deepStrictEqual(mappingsOf(inOneSection(inOneSection(map))), expected);
});

test('iterating over mappings in a different order', () => {
  var map = new SourceMapConsumer(util.testMap);
  var previousLine = -Infinity;
  var previousColumn = -Infinity;
  var previousSource = '';
  map.eachMapping(
    function (mapping) {
      assert.ok(mapping.source >= previousSource);

      if (mapping.source === previousSource) {
        assert.ok(mapping.originalLine >= previousLine);

        if (mapping.originalLine === previousLine) {
          assert.ok(mapping.originalColumn >= previousColumn);
          previousColumn = mapping.originalColumn;
        } else {
          previousLine = mapping.originalLine;
          previousColumn = -Infinity;
        }
      } else {
        previousSource = mapping.source;
        previousLine = -Infinity;
        previousColumn = -Infinity;
      }
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
});

test('iterating over mappings in a different order in indexed source maps', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);
  var previousLine = -Infinity;
  var previousColumn = -Infinity;
  var previousSource = '';
  map.eachMapping(
    function (mapping) {
      assert.ok(mapping.source >= previousSource);

      if (mapping.source === previousSource) {
        assert.ok(mapping.originalLine >= previousLine);

        if (mapping.originalLine === previousLine) {
          assert.ok(mapping.originalColumn >= previousColumn);
          previousColumn = mapping.originalColumn;
        } else {
          previousLine = mapping.originalLine;
          previousColumn = -Infinity;
        }
      } else {
        previousSource = mapping.source;
        previousLine = -Infinity;
        previousColumn = -Infinity;
      }
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
});

test('that we can set the context for `this` in eachMapping', () => {
  var map = new SourceMapConsumer(util.testMap);
  var context = {};
  map.eachMapping(function () {
    assert.equal(this, context);
  }, context);
});

test('that we can set the context for `this` in eachMapping in indexed source maps', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);
  var context = {};
  map.eachMapping(function () {
    assert.equal(this, context);
  }, context);
});

test('that the `sourcesContent` field has the original sources', () => {
  var map = new SourceMapConsumer(util.testMapWithSourcesContent);
  var sourcesContent = map.sourcesContent;

  assert.equal(
    sourcesContent[0],
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    sourcesContent[1],
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.equal(sourcesContent.length, 2);
});

test('that we can get the original sources for the sources', () => {
  var map = new SourceMapConsumer(util.testMapWithSourcesContent);
  var sources = map.sources;

  assert.equal(
    map.sourceContentFor(sources[0]),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor(sources[1]),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.equal(
    map.sourceContentFor('one.js'),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor('two.js'),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.throws(function () {
    map.sourceContentFor('');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('/the/root/three.js');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('three.js');
  }, Error);
});

test('that we can get the original source content with relative source paths', () => {
  var map = new SourceMapConsumer(util.testMapRelativeSources);
  var sources = map.sources;

  assert.equal(
    map.sourceContentFor(sources[0]),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor(sources[1]),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.equal(
    map.sourceContentFor('one.js'),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor('two.js'),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.throws(function () {
    map.sourceContentFor('');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('/the/root/three.js');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('three.js');
  }, Error);
});

test('that we can get the original source content for the sources on an indexed source map', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);
  var sources = map.sources;

  assert.equal(
    map.sourceContentFor(sources[0]),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor(sources[1]),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.equal(
    map.sourceContentFor('one.js'),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(
    map.sourceContentFor('two.js'),
    ' TWO.inc = function (n) {\n   return n + 1;\n };'
  );
  assert.throws(function () {
    map.sourceContentFor('');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('/the/root/three.js');
  }, Error);
  assert.throws(function () {
    map.sourceContentFor('three.js');
  }, Error);
});

test('hasContentsOfAllSources, single source with contents', () => {
  // Has one source: foo.js (with contents).
  var mapWithContents = new SourceMapGenerator();
  mapWithContents.addMapping({
    source: 'foo.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  mapWithContents.setSourceContent('foo.js', 'content of foo.js');
  var consumer = new SourceMapConsumer(mapWithContents.toJSON());
  assert.ok(consumer.hasContentsOfAllSources());
});

test('hasContentsOfAllSources, single source without contents', () => {
  // Has one source: foo.js (without contents).
  var mapWithoutContents = new SourceMapGenerator();
  mapWithoutContents.addMapping({
    source: 'foo.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  var consumer = new SourceMapConsumer(mapWithoutContents.toJSON());
  assert.ok(!consumer.hasContentsOfAllSources());
});

test('hasContentsOfAllSources, two sources with contents', () => {
  // Has two sources: foo.js (with contents) and bar.js (with contents).
  var mapWithBothContents = new SourceMapGenerator();
  mapWithBothContents.addMapping({
    source: 'foo.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  mapWithBothContents.addMapping({
    source: 'bar.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  mapWithBothContents.setSourceContent('foo.js', 'content of foo.js');
  mapWithBothContents.setSourceContent('bar.js', 'content of bar.js');
  var consumer = new SourceMapConsumer(mapWithBothContents.toJSON());
  assert.ok(consumer.hasContentsOfAllSources());
});

test('hasContentsOfAllSources, two sources one with and one without contents', () => {
  // Has two sources: foo.js (with contents) and bar.js (without contents).
  var mapWithoutSomeContents = new SourceMapGenerator();
  mapWithoutSomeContents.addMapping({
    source: 'foo.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  mapWithoutSomeContents.addMapping({
    source: 'bar.js',
    original: { line: 1, column: 10 },
    generated: { line: 1, column: 10 },
  });
  mapWithoutSomeContents.setSourceContent('foo.js', 'content of foo.js');
  var consumer = new SourceMapConsumer(mapWithoutSomeContents.toJSON());
  assert.ok(!consumer.hasContentsOfAllSources());
});

// ECMA-426 reads a sourcesContent entry that isn't a string or null as null:
// https://tc39.es/ecma426/#sec-GetOptionalListOfOptionalStrings
function mapWithContents(sourcesContent) {
  return {
    version: 3,
    sources: ['a.js', 'b.js', 'c.js'],
    sourcesContent: sourcesContent,
    names: [],
    mappings: 'AAAA,CCAA,CCAA',
  };
}

test('a sourcesContent entry that is not a string reads as no content', () => {
  var consumer = new SourceMapConsumer(
    mapWithContents(['A', { text: 'B' }, 1])
  );
  assert.deepStrictEqual(consumer.sourcesContent, ['A', null, null]);
  assert.strictEqual(consumer.sourceContentFor('a.js'), 'A');
  assert.strictEqual(consumer.sourceContentFor('b.js'), null);
  assert.strictEqual(consumer.sourceContentFor('c.js'), null);
  assert.strictEqual(consumer.hasContentsOfAllSources(), false);
});

test('a sourcesContent entry that is not a string reads as no content in an indexed map', () => {
  var map = mapWithContents(['A', { text: 'B' }, 1]);
  var section = { offset: { line: 0, column: 0 }, map: map };
  var nested = {
    offset: { line: 0, column: 0 },
    map: { version: 3, sections: [section] },
  };
  [section, nested].forEach(function (s) {
    var consumer = new SourceMapConsumer({ version: 3, sections: [s] });
    assert.strictEqual(consumer.sourceContentFor('a.js'), 'A');
    assert.strictEqual(consumer.sourceContentFor('b.js'), null);
    assert.strictEqual(consumer.sourceContentFor('c.js'), null);
    assert.strictEqual(consumer.hasContentsOfAllSources(), false);
  });
});

test('a sourcesContent entry that is not a string is left out when the map is copied', () => {
  var consumer = new SourceMapConsumer(mapWithContents(['A', 1, 'C']));
  assert.deepStrictEqual(
    SourceMapGenerator.fromSourceMap(consumer).toJSON().sourcesContent,
    ['A', null, 'C']
  );
});

test('SourceMapConsumer.fromSourceMap reads a content that is not a string as no content', () => {
  var generator = new SourceMapGenerator();
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });
  generator.setSourceContent('a.js', 1);
  var consumer = SourceMapConsumer.fromSourceMap(generator);
  assert.deepStrictEqual(consumer.sourcesContent, [null]);
  assert.strictEqual(consumer.sourceContentFor('a.js'), null);
  assert.strictEqual(consumer.hasContentsOfAllSources(), false);
});

test('sourceContentFor on an indexed map still finds a source by a name that is not a string', () => {
  // With the entry read as null, sourceContentFor() checks whether the map
  // has the source. That check must accept the same names as the lookup
  // that found the content before: 1 and new String('1') find '1'.
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['1'],
          sourcesContent: [1],
          names: [],
          mappings: '',
        },
      },
    ],
  });
  assert.strictEqual(consumer.sourceContentFor(1), null);
  assert.strictEqual(consumer.sourceContentFor(new String('1')), null);
});

test('sourceContentFor on an indexed map looks past a section whose lookup throws', () => {
  // A section with a sourceRoot throws a TypeError when it looks up a source
  // that isn't a string. Such a section used to come before the one with the
  // content, or not be reached, so sourceContentFor(1) returned 1.
  var withRoot = {
    version: 3,
    sourceRoot: 'src',
    sources: ['other.js'],
    names: [],
    mappings: '',
  };
  var withRootNoContent = Object.assign({}, withRoot, {
    sourcesContent: [null],
  });
  var one = {
    version: 3,
    sources: ['1'],
    sourcesContent: [1],
    names: [],
    mappings: '',
  };
  [
    [withRoot, one],
    [one, withRootNoContent],
    [withRoot, indexMapOf([one])],
    [one, indexMapOf([withRootNoContent])],
  ].forEach(function (maps) {
    assert.strictEqual(
      new SourceMapConsumer(indexMapOf(maps)).sourceContentFor(1),
      null
    );
  });

  // A source that no section has throws the section's error, as before.
  [
    indexMapOf([withRootNoContent]),
    indexMapOf([one, indexMapOf([withRootNoContent])]),
  ].forEach(function (map) {
    assert.throws(function () {
      new SourceMapConsumer(map).sourceContentFor(2);
    }, TypeError);
    assert.throws(function () {
      new SourceMapConsumer(map).sourceContentFor(2, true);
    }, TypeError);
  });
});

test('sourcesContent is copied without its constructor', () => {
  var sourcesContent = ['A', 1, 'C'];
  sourcesContent.constructor = null;
  var consumer = new SourceMapConsumer(mapWithContents(sourcesContent));
  assert.deepStrictEqual(consumer.sourcesContent, ['A', null, 'C']);
  assert.ok(Array.isArray(consumer.sourcesContent));

  var withSpecies = ['A', 1, 'C'];
  withSpecies.constructor = {};
  withSpecies.constructor[Symbol.species] = function () {
    return {};
  };
  consumer = new SourceMapConsumer(mapWithContents(withSpecies));
  assert.strictEqual(consumer.hasContentsOfAllSources(), false);
});

test('the consumer of a map with valid sourcesContent keeps its array', () => {
  var sourcesContent = ['A', null, undefined];
  var consumer = new SourceMapConsumer(mapWithContents(sourcesContent));
  assert.strictEqual(consumer.sourcesContent, sourcesContent);
});

test('sourcesContent is read without calling its methods', () => {
  // Constructing a consumer never called methods on the caller's array.
  function withoutMethods(array) {
    array.some = array.map = array.slice = array.forEach = null;
    return array;
  }
  var valid = withoutMethods(['A', null, 'C']);
  assert.strictEqual(
    new SourceMapConsumer(mapWithContents(valid)).sourcesContent,
    valid
  );
  assert.deepStrictEqual(
    new SourceMapConsumer(mapWithContents(withoutMethods(['A', 1, 'C'])))
      .sourcesContent,
    ['A', null, 'C']
  );
});

test('sourceRoot + generatedPositionFor', () => {
  var map = new SourceMapGenerator({
    sourceRoot: 'foo/bar',
    file: 'baz.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'bang.coffee',
  });
  map.addMapping({
    original: { line: 5, column: 5 },
    generated: { line: 6, column: 6 },
    source: 'bang.coffee',
  });
  map = new SourceMapConsumer(map.toString(), 'http://example.com/');

  // Should handle without sourceRoot.
  var pos = map.generatedPositionFor({
    line: 1,
    column: 1,
    source: 'bang.coffee',
  });

  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);

  // Should handle with sourceRoot.
  var pos = map.generatedPositionFor({
    line: 1,
    column: 1,
    source: 'foo/bar/bang.coffee',
  });

  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);

  // Should handle absolute case.
  var pos = map.generatedPositionFor({
    line: 1,
    column: 1,
    source: 'http://example.com/foo/bar/bang.coffee',
  });

  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);
});

test('sourceRoot + generatedPositionFor for path above the root', () => {
  var map = new SourceMapGenerator({
    sourceRoot: 'foo/bar',
    file: 'baz.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: '../bang.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  // Should handle with sourceRoot.
  var pos = map.generatedPositionFor({
    line: 1,
    column: 1,
    source: 'foo/bang.coffee',
  });

  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);
});

test('allGeneratedPositionsFor for line', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'bar.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 1 },
    generated: { line: 3, column: 2 },
    source: 'bar.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 2 },
    generated: { line: 3, column: 3 },
    source: 'bar.coffee',
  });
  map.addMapping({
    original: { line: 3, column: 1 },
    generated: { line: 4, column: 2 },
    source: 'bar.coffee',
  });
  map = new SourceMapConsumer(map.toString(), 'http://example.com/');

  var mappings = map.allGeneratedPositionsFor({
    line: 2,
    source: 'bar.coffee',
  });

  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].line, 3);
  assert.equal(mappings[0].column, 2);
  assert.equal(mappings[1].line, 3);
  assert.equal(mappings[1].column, 3);

  mappings = map.allGeneratedPositionsFor({
    line: 2,
    source: 'http://example.com/bar.coffee',
  });

  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].line, 3);
  assert.equal(mappings[0].column, 2);
  assert.equal(mappings[1].line, 3);
  assert.equal(mappings[1].column, 3);
});

test('allGeneratedPositionsFor for line fuzzy', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'bar.coffee',
  });
  map.addMapping({
    original: { line: 3, column: 1 },
    generated: { line: 4, column: 2 },
    source: 'bar.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  var mappings = map.allGeneratedPositionsFor({
    line: 2,
    source: 'bar.coffee',
  });

  assert.equal(mappings.length, 1);
  assert.equal(mappings[0].line, 4);
  assert.equal(mappings[0].column, 2);
});

test('allGeneratedPositionsFor for empty source map', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map = new SourceMapConsumer(map.toString());

  var mappings = map.allGeneratedPositionsFor({
    line: 2,
    source: 'bar.coffee',
  });

  assert.equal(mappings.length, 0);
});

// https://github.com/7rulnik/source-map-js/issues/83
test('original-position lookups when an earlier source has no mappings', () => {
  // gen 1:0 -> b.js 1:0; a.js has no mappings.
  var map = {
    version: 3,
    names: [],
    sources: ['a.js', 'b.js'],
    mappings: 'ACAA',
  };

  assert.deepStrictEqual(
    new SourceMapConsumer(map).generatedPositionFor({
      source: 'b.js',
      line: 1,
      column: 0,
    }),
    { line: 1, column: 0, lastColumn: null }
  );
  assert.deepStrictEqual(
    new SourceMapConsumer(map).generatedPositionFor({
      source: 'a.js',
      line: 1,
      column: 0,
    }),
    { line: null, column: null, lastColumn: null }
  );
  assert.deepStrictEqual(
    new SourceMapConsumer(map).allGeneratedPositionsFor({
      source: 'b.js',
      line: 1,
    }),
    [{ line: 1, column: 0, lastColumn: null }]
  );

  var sources = [];
  new SourceMapConsumer(map).eachMapping(
    function (m) {
      sources.push(m.source);
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
  assert.deepStrictEqual(sources, ['b.js']);
});

// https://github.com/7rulnik/source-map-js/issues/107
test('lookups on a source map with 300,000 sources', () => {
  var n = 300000;
  var sources = [];
  for (var i = 0; i < n; i++) {
    sources.push('s' + i + '.js');
  }
  // Generated 1:i -> s{i}.js 1:0, one mapping per source.
  var map = new SourceMapConsumer({
    version: 3,
    names: [],
    sources: sources,
    mappings: ('AAAA,' + 'CCAA,'.repeat(n - 1)).slice(0, -1),
  });

  assert.deepStrictEqual(
    map.generatedPositionFor({
      source: 's' + (n - 1) + '.js',
      line: 1,
      column: 0,
    }),
    { line: 1, column: n - 1, lastColumn: null }
  );
  var pos = map.originalPositionFor({ line: 1, column: 1 });
  assert.deepStrictEqual([pos.source, pos.line, pos.column], ['s1.js', 1, 0]);
});

// https://github.com/7rulnik/source-map-js/issues/101
test('allGeneratedPositionsFor never returns positions of another source', () => {
  // gen 1:0 -> a.js 1:0, gen 1:1 -> b.js 1:3
  var map = new SourceMapConsumer({
    version: 3,
    names: [],
    sources: ['a.js', 'b.js'],
    mappings: 'AAAA,CCAG',
  });

  // Nothing in a.js at or after the requested position: the search used to
  // continue into b.js and return its mapping.
  assert.deepStrictEqual(
    map.allGeneratedPositionsFor({ source: 'a.js', line: 5 }),
    []
  );
  assert.deepStrictEqual(
    map.allGeneratedPositionsFor({ source: 'a.js', line: 1, column: 3 }),
    []
  );
  // a.js's last line and b.js's first line are both line 1: b.js's mapping
  // used to be appended to a.js's.
  assert.deepStrictEqual(
    map.allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
    [{ line: 1, column: 0, lastColumn: null }]
  );
  assert.deepStrictEqual(
    map.allGeneratedPositionsFor({ source: 'b.js', line: 1 }),
    [{ line: 1, column: 1, lastColumn: null }]
  );
});

function generatedPositions(sections, args) {
  return new SourceMapConsumer({ version: 3, sections: sections })
    .allGeneratedPositionsFor(args)
    .map(function (p) {
      return [p.line, p.column];
    });
}

function section(line, column, sources, mappings) {
  return {
    offset: { line: line, column: column },
    map: { version: 3, names: [], sources: sources, mappings: mappings },
  };
}

// https://github.com/7rulnik/source-map-js/issues/103
test('allGeneratedPositionsFor on an indexed source map', () => {
  var sections = [
    section(0, 0, ['a.js'], 'AAAA'),
    section(1, 4, ['b.js'], 'AAAA'),
  ];
  assert.deepStrictEqual(
    new SourceMapConsumer({
      version: 3,
      sections: sections,
    }).allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
    [{ line: 1, column: 0, lastColumn: null }]
  );
  assert.deepStrictEqual(
    generatedPositions(sections, { source: 'b.js', line: 1 }),
    [[2, 4]]
  );
  assert.deepStrictEqual(
    generatedPositions(sections, { source: 'b.js', line: 1, column: 0 }),
    [[2, 4]]
  );
  assert.deepStrictEqual(
    generatedPositions(sections, { source: 'nope.js', line: 1 }),
    []
  );
});

test('allGeneratedPositionsFor on an indexed source map matches the same map without sections', () => {
  var basic = new SourceMapConsumer(util.testMap);
  var indexed = new SourceMapConsumer(util.indexedTestMap);
  var sources = ['one.js', 'two.js', '/the/root/one.js', 'missing.js'];
  sources.forEach(function (source) {
    for (var line = 1; line <= 3; line++) {
      [undefined, 0, 1, 11, 99].forEach(function (column) {
        var args = { source: source, line: line };
        if (column !== undefined) {
          args.column = column;
        }
        assert.deepStrictEqual(
          indexed.allGeneratedPositionsFor(args),
          basic.allGeneratedPositionsFor(args),
          JSON.stringify(args)
        );
      });
    }
  });
});

test('allGeneratedPositionsFor on an indexed source map searches every section', () => {
  // a.js is in both sections.
  assert.deepStrictEqual(
    generatedPositions(
      [section(0, 0, ['a.js'], 'AAAA'), section(2, 0, ['a.js'], 'AAAA')],
      { source: 'a.js', line: 1 }
    ),
    [
      [1, 0],
      [3, 0],
    ]
  );

  // Without a column, the closest line at or after the requested one is
  // picked across all sections: a.js line 3 in the first section, not line 1
  // in the second.
  var fuzzy = [
    section(0, 0, ['a.js'], 'AAEA'),
    section(1, 0, ['a.js'], 'AAAA'),
  ];
  assert.deepStrictEqual(
    generatedPositions(fuzzy, { source: 'a.js', line: 2 }),
    [[1, 0]]
  );
  assert.deepStrictEqual(
    generatedPositions(fuzzy, { source: 'a.js', line: 1 }),
    [[2, 0]]
  );

  // Listed in a section, but without mappings.
  assert.deepStrictEqual(
    generatedPositions([section(0, 0, ['a.js', 'c.js'], 'AAAA')], {
      source: 'c.js',
      line: 1,
    }),
    []
  );

  // A nested indexed source map.
  var nested = [
    section(0, 0, ['x.js'], 'AAAA'),
    {
      offset: { line: 1, column: 0 },
      map: { version: 3, sections: [section(0, 2, ['n.js'], 'AAAA')] },
    },
  ];
  assert.deepStrictEqual(
    generatedPositions(nested, { source: 'n.js', line: 1 }),
    [[2, 2]]
  );
  // generatedPositionFor calls _findSourceIndex on each section's consumer,
  // so on a nested map it threw until indexed consumers had one.
  assert.deepStrictEqual(
    new SourceMapConsumer({
      version: 3,
      sections: nested,
    }).generatedPositionFor({ source: 'n.js', line: 1, column: 0 }),
    { line: 2, column: 2, lastColumn: null }
  );
});

// https://github.com/7rulnik/source-map-js/issues/106
test('generatedPositionFor on an indexed source map when a section has no match', () => {
  // b.js is only mapped at original line 5: nothing at or before line 1.
  var one = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAAA'),
      section(5, 3, ['b.js'], 'AAIA'),
    ],
  });
  assert.deepStrictEqual(
    one.generatedPositionFor({ source: 'b.js', line: 1, column: 0 }),
    { line: null, column: null, lastColumn: null }
  );

  // a.js is in two sections. The first only maps original line 5, the second
  // maps 1:0 exactly.
  var two = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAIA'),
      section(3, 0, ['a.js'], 'AAAA'),
    ],
  });
  assert.deepStrictEqual(
    two.generatedPositionFor({ source: 'a.js', line: 1, column: 0 }),
    { line: 4, column: 0, lastColumn: null }
  );
});

test('generatedPositionFor on an indexed source map matches the same map without sections', () => {
  var basic = new SourceMapConsumer(util.testMap);
  var indexed = new SourceMapConsumer(util.indexedTestMap);
  var biases = [
    SourceMapConsumer.GREATEST_LOWER_BOUND,
    SourceMapConsumer.LEAST_UPPER_BOUND,
  ];
  ['one.js', 'two.js', '/the/root/one.js', 'missing.js'].forEach(
    function (source) {
      for (var line = 1; line <= 3; line++) {
        [0, 1, 11, 99].forEach(function (column) {
          biases.forEach(function (bias) {
            var args = {
              source: source,
              line: line,
              column: column,
              bias: bias,
            };
            assert.deepStrictEqual(
              indexed.generatedPositionFor(args),
              basic.generatedPositionFor(args),
              JSON.stringify(args)
            );
          });
        });
      }
    }
  );
});

// https://github.com/7rulnik/source-map-js/issues/108
test('computeColumnSpans on an indexed source map', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sections: [section(0, 0, ['a.js'], 'AAAA,EAAE')],
  });
  map.computeColumnSpans();
  assert.deepStrictEqual(
    map.allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
    [
      { line: 1, column: 0, lastColumn: 1 },
      { line: 1, column: 2, lastColumn: Infinity },
    ]
  );
  assert.deepStrictEqual(
    map.generatedPositionFor({ source: 'a.js', line: 1, column: 0 }),
    { line: 1, column: 0, lastColumn: 1 }
  );

  // A span ends where the next section starts on the same line.
  map = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAAA'),
      section(0, 10, ['b.js'], 'AAAA'),
    ],
  });
  map.computeColumnSpans();
  assert.deepStrictEqual(
    map.generatedPositionFor({ source: 'a.js', line: 1, column: 0 }),
    { line: 1, column: 0, lastColumn: 9 }
  );
  assert.deepStrictEqual(
    map.generatedPositionFor({ source: 'b.js', line: 1, column: 0 }),
    { line: 1, column: 10, lastColumn: Infinity }
  );
});

test('computeColumnSpans on an indexed source map matches the same map without sections', () => {
  var basic = new SourceMapConsumer(util.testMap);
  var indexed = new SourceMapConsumer(util.indexedTestMap);
  basic.computeColumnSpans();
  indexed.computeColumnSpans();
  ['one.js', 'two.js'].forEach(function (source) {
    for (var line = 1; line <= 3; line++) {
      assert.deepStrictEqual(
        indexed.allGeneratedPositionsFor({ source: source, line: line }),
        basic.allGeneratedPositionsFor({ source: source, line: line })
      );
      [0, 1, 11].forEach(function (column) {
        var args = { source: source, line: line, column: column };
        assert.deepStrictEqual(
          indexed.generatedPositionFor(args),
          basic.generatedPositionFor(args),
          JSON.stringify(args)
        );
      });
    }
  });
});

test('allGeneratedPositionsFor for column', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 2 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 3 },
    source: 'foo.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  var mappings = map.allGeneratedPositionsFor({
    line: 1,
    column: 1,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].line, 1);
  assert.equal(mappings[0].column, 2);
  assert.equal(mappings[1].line, 1);
  assert.equal(mappings[1].column, 3);
});

test('allGeneratedPositionsFor for column fuzzy', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 2 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 3 },
    source: 'foo.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  var mappings = map.allGeneratedPositionsFor({
    line: 1,
    column: 0,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].line, 1);
  assert.equal(mappings[0].column, 2);
  assert.equal(mappings[1].line, 1);
  assert.equal(mappings[1].column, 3);
});

test('allGeneratedPositionsFor for column on different line fuzzy', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 2, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 1 },
    generated: { line: 2, column: 3 },
    source: 'foo.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  var mappings = map.allGeneratedPositionsFor({
    line: 1,
    column: 0,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 0);
});

test('column spans match originalPositionFor() when mappings share a position', () => {
  // Up to three mappings at column 2: without a source, from a.js or from
  // b.js. Then one at column 4, or the end of the line.
  var kinds = ['A', 'AAAA', 'ACAA'];
  function tied(length) {
    if (length === 0) return [[]];
    return tied(length - 1).reduce(function (all, rest) {
      return all.concat(
        kinds.map(function (kind) {
          return rest.concat([kind]);
        })
      );
    }, []);
  }
  [1, 2, 3].forEach(function (length) {
    tied(length).forEach(function (picked) {
      [[], ['EACA']].forEach(function (after) {
        var source = 0;
        // Each mapping has an original line of its own.
        var segments = picked.map(function (kind, i) {
          var column = i === 0 ? 'E' : 'A';
          if (kind === 'A') return column;
          var next = kind === 'ACAA' ? 1 : 0;
          var out = column + encodeVLQ(next - source) + 'CA';
          source = next;
          return out;
        });
        var map = {
          version: 3,
          sources: ['a.js', 'b.js'],
          names: [],
          mappings: ['AAAA'].concat(segments, after).join(',') + ';AACA',
        };
        [map, inOneSection(map)].forEach(function (m) {
          var consumer = new SourceMapConsumer(m);
          consumer.computeColumnSpans();
          [0, 1, 2, 3, 4, 5].forEach(function (column) {
            var original = consumer.originalPositionFor({
              line: 1,
              column: column,
            });
            // The mappings whose span has this column.
            var spans = [];
            consumer.eachMapping(function (mapping) {
              if (mapping.source === null || mapping.generatedLine > 1) return;
              var position = consumer.generatedPositionFor({
                source: mapping.source,
                line: mapping.originalLine,
                column: mapping.originalColumn,
              });
              assert.equal(position.column, mapping.generatedColumn);
              if (position.column <= column && column <= position.lastColumn) {
                spans.push([mapping.source, mapping.originalLine]);
              }
            });
            assert.deepStrictEqual(
              spans,
              original.source === null
                ? []
                : [[original.source, original.line]],
              map.mappings + ' at column ' + column
            );
          });
        });
      });
    });
  });
});

test('computeColumnSpans skips a tied mapping whose source is outside the sources', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    // Two mappings at column 2, the second with the source index 1.
    mappings: 'AAAA,EACA,ACAA,EDCA',
  });
  consumer.computeColumnSpans();
  assert.deepStrictEqual(
    {
      ...consumer.generatedPositionFor({ source: 'a.js', line: 2, column: 0 }),
    },
    { line: 1, column: 2, lastColumn: 3 }
  );
});

test('computeColumnSpans', () => {
  var map = new SourceMapGenerator({
    file: 'generated.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 1, column: 1 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 1 },
    generated: { line: 2, column: 1 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 2 },
    generated: { line: 2, column: 10 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 2, column: 3 },
    generated: { line: 2, column: 20 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 3, column: 1 },
    generated: { line: 3, column: 1 },
    source: 'foo.coffee',
  });
  map.addMapping({
    original: { line: 3, column: 2 },
    generated: { line: 3, column: 2 },
    source: 'foo.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  map.computeColumnSpans();

  var mappings = map.allGeneratedPositionsFor({
    line: 1,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 1);
  assert.equal(mappings[0].lastColumn, Infinity);

  var mappings = map.allGeneratedPositionsFor({
    line: 2,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 3);
  assert.equal(mappings[0].lastColumn, 9);
  assert.equal(mappings[1].lastColumn, 19);
  assert.equal(mappings[2].lastColumn, Infinity);

  var mappings = map.allGeneratedPositionsFor({
    line: 3,
    source: 'foo.coffee',
  });

  assert.equal(mappings.length, 2);
  assert.equal(mappings[0].lastColumn, 1);
  assert.equal(mappings[1].lastColumn, Infinity);
});

test('a source with a URL in its query is found by its name', () => {
  // From webpack-dev-server 3.
  var name = 'webpack:///(webpack)-dev-server/client?http://localhost:8080';
  var map = {
    version: 3,
    sources: [name],
    sourcesContent: ['content'],
    names: [],
    mappings: 'AAAA',
  };
  [map, inOneSection(map)].forEach(function (m) {
    var consumer = new SourceMapConsumer(m);
    assert.deepStrictEqual(consumer.sources, [name]);
    assert.equal(consumer.sourceContentFor(name), 'content');
    assert.equal(
      consumer.originalPositionFor({ line: 1, column: 0 }).source,
      name
    );
    assert.equal(
      consumer.generatedPositionFor({ source: name, line: 1, column: 0 }).line,
      1
    );
  });
});

test('sourceRoot + originalPositionFor', () => {
  var map = new SourceMapGenerator({
    sourceRoot: 'foo/bar',
    file: 'baz.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'bang.coffee',
  });
  map = new SourceMapConsumer(map.toString());

  var pos = map.originalPositionFor({
    line: 2,
    column: 2,
  });

  // Should always have the prepended source root
  assert.equal(pos.source, 'foo/bar/bang.coffee');
  assert.equal(pos.line, 1);
  assert.equal(pos.column, 1);
});

test('github issue #56', () => {
  var map = new SourceMapGenerator({
    sourceRoot: 'http://',
    file: 'www.example.com/foo.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'www.example.com/original.js',
  });
  map = new SourceMapConsumer(map.toString());

  var sources = map.sources;
  assert.equal(sources.length, 1);
  assert.equal(sources[0], 'http://www.example.com/original.js');
});

// Was github issue #43, but that's no longer valid.
test('source resolution with sourceMapURL', () => {
  var map = new SourceMapGenerator({
    sourceRoot: '',
    file: 'foo.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'original.js',
  });
  map = new SourceMapConsumer(map.toString(), 'http://cdn.example.com');

  var sources = map.sources;
  assert.equal(sources.length, 1, 'Should only be one source.');
  assert.equal(
    sources[0],
    'http://cdn.example.com/original.js',
    'Should be joined with the source map URL.'
  );
});

test('sourceRoot prepending', () => {
  var map = new SourceMapGenerator({
    sourceRoot: 'http://example.com/foo/bar',
    file: 'foo.js',
  });
  map.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: '/original.js',
  });
  map = new SourceMapConsumer(map.toString());

  var sources = map.sources;
  assert.equal(sources.length, 1, 'Should only be one source.');
  assert.equal(
    sources[0],
    'http://example.com/foo/bar/original.js',
    'Source include the source root.'
  );
});

test('indexed source map errors when sections are out of order by line', () => {
  // Make a deep copy of the indexedTestMap
  var misorderedIndexedTestMap = JSON.parse(
    JSON.stringify(util.indexedTestMap)
  );

  misorderedIndexedTestMap.sections[0].offset = {
    line: 2,
    column: 0,
  };

  assert.throws(function () {
    new SourceMapConsumer(misorderedIndexedTestMap);
  }, Error);
});

test('indexed source map errors on invalid section offsets', () => {
  var invalid = [
    -1,
    1.5,
    NaN,
    Infinity,
    -Infinity,
    1e999,
    9007199254740992,
    '1',
    null,
    undefined,
    {},
  ];

  invalid.forEach(function (value) {
    ['line', 'column'].forEach(function (field) {
      var map = JSON.parse(JSON.stringify(util.indexedTestMap));
      map.sections[0].offset[field] = value;

      assert.throws(
        function () {
          new SourceMapConsumer(map);
        },
        Error,
        'offset.' + field + ' = ' + String(value)
      );
    });
  });
});

test('indexed source map errors when section offset line is too large', () => {
  var map = JSON.parse(JSON.stringify(util.indexedTestMap));
  map.sections[1].offset = { line: 1e7 + 1, column: 0 };

  assert.throws(function () {
    new SourceMapConsumer(map);
  }, /must not exceed/);
});

test('indexed source map accepts large valid section offsets', () => {
  var map = JSON.parse(JSON.stringify(util.indexedTestMap));
  map.sections[0].offset = { line: 0, column: 5000000 };
  map.sections[1].offset = { line: 1e7, column: 0 };

  var consumer = new SourceMapConsumer(map);
  var pos = consumer.originalPositionFor({ line: 1e7 + 1, column: 1 });
  assert.equal(pos.source, '/the/root/two.js');
  pos = consumer.originalPositionFor({ line: 1, column: 5000001 });
  assert.equal(pos.source, '/the/root/one.js');
});

function nestedIndexedMap(depth, offsetLine) {
  var map = {
    version: 3,
    sources: ['a.js'],
    sourcesContent: ['a'],
    names: [],
    mappings: 'AAAA',
  };
  for (var i = 0; i < depth; i++) {
    map = {
      version: 3,
      sections: [{ offset: { line: offsetLine, column: 0 }, map: map }],
    };
  }
  return map;
}

test('nested indexed source map offsets add up', () => {
  var consumer = new SourceMapConsumer(nestedIndexedMap(5, 1000));
  var lines = [];
  consumer.eachMapping(function (m) {
    lines.push(m.generatedLine);
  });
  assert.deepEqual(lines, [5001]);
});

test('nested indexed source map errors when total offset line is too large', () => {
  // Each level is within the bound, but together they exceed it.
  new SourceMapConsumer(nestedIndexedMap(2, 5e6));
  assert.throws(function () {
    new SourceMapConsumer(nestedIndexedMap(3, 5e6));
  }, /including offsets of nested sections/);
});

test('nested indexed source map sources is linear in depth', () => {
  // CVE-2026-93749: the sources getter used to re-read each nested
  // consumer's sources per item, which is exponential in the nesting depth.
  var depth = 12;
  var consumer = new SourceMapConsumer(nestedIndexedMap(depth, 1));
  var innermost = consumer;
  for (var i = 0; i < depth; i++) {
    innermost = innermost._sections[0].consumer;
  }
  var reads = 0;
  var innermostSources = innermost.sources;
  Object.defineProperty(innermost, 'sources', {
    get: function () {
      reads++;
      return innermostSources;
    },
  });

  assert.deepEqual(consumer.sources, ['a.js']);
  assert.equal(reads, 1);
});

var SECTION_URL = 'https://example.com/section.map';

test('indexed source map section with a url and no map throws the url error', () => {
  [
    { offset: { line: 0, column: 0 }, url: SECTION_URL },
    { offset: { line: 0, column: 0 }, url: SECTION_URL, map: null },
    { offset: { line: 0, column: 0 }, url: SECTION_URL, map: undefined },
  ].forEach(function (section) {
    assert.throws(
      function () {
        new SourceMapConsumer({ version: 3, sections: [section] });
      },
      {
        name: 'Error',
        message: 'Support for url field in sections not implemented.',
      }
    );
  });
});

test('indexed source map section with a url and an invalid map fails on the map', () => {
  assert.throws(
    function () {
      new SourceMapConsumer({
        version: 3,
        sections: [
          { offset: { line: 0, column: 0 }, url: SECTION_URL, map: {} },
        ],
      });
    },
    { message: '"version" is a required argument.' }
  );
});

test('indexed source map section url does not change the result', () => {
  function consume(url) {
    var section = {
      offset: { line: 1, column: 2 },
      map: {
        version: 3,
        sourceRoot: 'src',
        sources: ['a.js'],
        sourcesContent: ['a'],
        names: ['n'],
        mappings: 'AAAAA',
      },
    };
    if (url) {
      section.url = url;
    }
    var consumer = new SourceMapConsumer(
      { version: 3, sections: [section] },
      'https://example.com/js/app.js.map'
    );
    var mappings = [];
    consumer.eachMapping(function (m) {
      mappings.push(m);
    });
    return {
      sources: consumer.sources,
      content: consumer.sourceContentFor(consumer.sources[0]),
      mappings: mappings,
    };
  }

  var expected = consume(null);
  assert.deepEqual(expected.sources, ['https://example.com/js/src/a.js']);
  assert.deepEqual(consume(SECTION_URL), expected);
  assert.deepEqual(consume('section.map'), expected);
});

test('nested indexed source map ignores a section url next to a map at every level', () => {
  var map = nestedIndexedMap(3, 1000);
  for (var m = map; m.sections; m = m.sections[0].map) {
    m.sections[0].url = SECTION_URL;
  }
  var lines = [];
  new SourceMapConsumer(map).eachMapping(function (mapping) {
    lines.push(mapping.generatedLine);
  });
  assert.deepEqual(lines, [3001]);
});

test('nested indexed source map section with a url and no map throws the url error', () => {
  var map = nestedIndexedMap(3, 1000);
  var section = map.sections[0];
  while (section.map.sections) {
    section = section.map.sections[0];
  }
  delete section.map;
  section.url = SECTION_URL;
  assert.throws(
    function () {
      new SourceMapConsumer(map);
    },
    { message: 'Support for url field in sections not implemented.' }
  );
});

// A negative original line or column is invalid. ECMA-426 keeps the mapping
// without its original position, and these tests check that the consumer
// does that without throwing anywhere.
test('a mapping with a negative original line or column keeps its name but not its position', () => {
  function consumer(mappings) {
    return new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: ['n'],
      mappings: mappings,
    });
  }
  ['AADAA', 'AAADA'].forEach(function (mappings) {
    var mapped = [];
    consumer(mappings).eachMapping(function (m) {
      mapped.push([m.source, m.originalLine, m.originalColumn, m.name]);
    });
    assert.deepStrictEqual(mapped, [[null, null, null, 'n']]);
    assert.deepStrictEqual(
      consumer(mappings).originalPositionFor({ line: 1, column: 0 }),
      { source: null, line: null, column: null, name: 'n' }
    );
    assert.deepStrictEqual(
      consumer(mappings).allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
      []
    );
  });

  // The line and column still count for the next segment: -1 then +1.
  var mapped = [];
  consumer('AADD,CACC').eachMapping(function (m) {
    mapped.push([
      m.generatedColumn,
      m.source,
      m.originalLine,
      m.originalColumn,
    ]);
  });
  assert.deepStrictEqual(mapped, [
    [0, null, null, null],
    [1, 'a.js', 1, 0],
  ]);

  var node = SourceNode.fromStringWithSourceMap('x', consumer('AADAA'), 'dir');
  assert.equal(node.toString(), 'x');
});

test('github issue #64', () => {
  var map = new SourceMapConsumer({
    version: 3,
    file: 'foo.js',
    sourceRoot: 'http://example.com/',
    sources: ['/a'],
    names: [],
    mappings: 'AACA',
    sourcesContent: ['foo'],
  });

  assert.equal(map.sourceContentFor('a'), 'foo');
  assert.equal(map.sourceContentFor('/a'), 'foo');
});

test('full source content with sourceMapURL', () => {
  var map = new SourceMapConsumer(
    {
      version: 3,
      file: 'foo.js',
      sourceRoot: '',
      sources: ['original.js'],
      names: [],
      mappings: 'AACA',
      sourcesContent: ['yellow warbler'],
    },
    'http://cdn.example.com'
  );

  var sources = map.sources;
  assert.equal(
    map.sourceContentFor('http://cdn.example.com/original.js'),
    'yellow warbler',
    'Source content should be found using full URL'
  );
});

test('bug 885597', () => {
  var map = new SourceMapConsumer({
    version: 3,
    file: 'foo.js',
    sourceRoot: 'file:///Users/AlGore/Invented/The/Internet/',
    sources: ['/a'],
    names: [],
    mappings: 'AACA',
    sourcesContent: ['foo'],
  });

  var s = map.sources[0];
  assert.equal(map.sourceContentFor(s), 'foo');
});

test('github issue #72, duplicate sources', () => {
  var map = new SourceMapConsumer({
    version: 3,
    file: 'foo.js',
    sources: ['source1.js', 'source1.js', 'source3.js'],
    names: [],
    mappings: ';EAAC;;IAEE;;MEEE',
    sourceRoot: 'http://example.com',
  });

  var pos = map.originalPositionFor({
    line: 2,
    column: 2,
  });
  assert.equal(pos.source, 'http://example.com/source1.js');
  assert.equal(pos.line, 1);
  assert.equal(pos.column, 1);

  var pos = map.originalPositionFor({
    line: 4,
    column: 4,
  });
  assert.equal(pos.source, 'http://example.com/source1.js');
  assert.equal(pos.line, 3);
  assert.equal(pos.column, 3);

  var pos = map.originalPositionFor({
    line: 6,
    column: 6,
  });
  assert.equal(pos.source, 'http://example.com/source3.js');
  assert.equal(pos.line, 5);
  assert.equal(pos.column, 5);
});

test('github issue #72, duplicate names', () => {
  var map = new SourceMapConsumer({
    version: 3,
    file: 'foo.js',
    sources: ['source.js'],
    names: ['name1', 'name1', 'name3'],
    mappings: ';EAACA;;IAEEA;;MAEEE',
    sourceRoot: 'http://example.com',
  });

  var pos = map.originalPositionFor({
    line: 2,
    column: 2,
  });
  assert.equal(pos.name, 'name1');
  assert.equal(pos.line, 1);
  assert.equal(pos.column, 1);

  var pos = map.originalPositionFor({
    line: 4,
    column: 4,
  });
  assert.equal(pos.name, 'name1');
  assert.equal(pos.line, 3);
  assert.equal(pos.column, 3);

  var pos = map.originalPositionFor({
    line: 6,
    column: 6,
  });
  assert.equal(pos.name, 'name3');
  assert.equal(pos.line, 5);
  assert.equal(pos.column, 5);
});

test('SourceMapConsumer.fromSourceMap', () => {
  var smg = new SourceMapGenerator({
    sourceRoot: 'http://example.com/',
    file: 'foo.js',
  });
  smg.addMapping({
    original: { line: 1, column: 1 },
    generated: { line: 2, column: 2 },
    source: 'bar.js',
  });
  smg.addMapping({
    original: { line: 2, column: 2 },
    generated: { line: 4, column: 4 },
    source: 'baz.js',
    name: 'dirtMcGirt',
  });
  smg.setSourceContent('baz.js', 'baz.js content');

  var smc = SourceMapConsumer.fromSourceMap(smg);
  assert.equal(smc.file, 'foo.js');
  assert.equal(smc.sourceRoot, 'http://example.com/');
  assert.equal(smc.sources.length, 2);
  assert.equal(smc.sources[0], 'http://example.com/bar.js');
  assert.equal(smc.sources[1], 'http://example.com/baz.js');
  assert.equal(smc.sourceContentFor('baz.js'), 'baz.js content');

  var pos = smc.originalPositionFor({
    line: 2,
    column: 2,
  });
  assert.equal(pos.line, 1);
  assert.equal(pos.column, 1);
  assert.equal(pos.source, 'http://example.com/bar.js');
  assert.equal(pos.name, null);

  pos = smc.generatedPositionFor({
    line: 1,
    column: 1,
    source: 'http://example.com/bar.js',
  });
  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);

  pos = smc.originalPositionFor({
    line: 4,
    column: 4,
  });
  assert.equal(pos.line, 2);
  assert.equal(pos.column, 2);
  assert.equal(pos.source, 'http://example.com/baz.js');
  assert.equal(pos.name, 'dirtMcGirt');

  pos = smc.generatedPositionFor({
    line: 2,
    column: 2,
    source: 'http://example.com/baz.js',
  });
  assert.equal(pos.line, 4);
  assert.equal(pos.column, 4);
});

test('issue #191', () => {
  var generator = new SourceMapGenerator({ file: 'a.css' });
  generator.addMapping({
    source: 'b.css',
    original: {
      line: 1,
      column: 0,
    },
    generated: {
      line: 1,
      column: 0,
    },
  });

  // Create a SourceMapConsumer from the SourceMapGenerator, ...
  var consumer = SourceMapConsumer.fromSourceMap(generator);
  // ... and then try and use the SourceMapGenerator again. This should not
  // throw.
  generator.toJSON();

  assert.ok(
    true,
    'Using a SourceMapGenerator again after creating a ' +
      'SourceMapConsumer from it should not throw'
  );
});

test('sources where their prefix is the source root: issue #199', () => {
  var testSourceMap = {
    version: 3,
    sources: ['/source/app/app/app.js'],
    names: ['System'],
    mappings: 'AAAAA',
    file: 'app/app.js',
    sourcesContent: ["'use strict';"],
    sourceRoot: '/source/',
  };

  var consumer = new SourceMapConsumer(testSourceMap);

  function consumerHasSource(s) {
    assert.ok(consumer.sourceContentFor(s));
  }

  consumer.sources.forEach(consumerHasSource);
  testSourceMap.sources.forEach(consumerHasSource);
});

test('sources where their prefix is the source root and the source root is a url: issue #199', () => {
  var testSourceMap = {
    version: 3,
    sources: ['http://example.com/source/app/app/app.js'],
    names: ['System'],
    mappings: 'AAAAA',
    sourcesContent: ["'use strict';"],
    sourceRoot: 'http://example.com/source/',
  };

  var consumer = new SourceMapConsumer(testSourceMap);

  function consumerHasSource(s) {
    assert.ok(consumer.sourceContentFor(s));
  }

  consumer.sources.forEach(consumerHasSource);
  testSourceMap.sources.forEach(consumerHasSource);
});

test('consuming names and sources that are numbers', () => {
  var testSourceMap = {
    version: 3,
    sources: [0],
    names: [1],
    mappings: 'AAAAA',
  };

  var consumer = new SourceMapConsumer(testSourceMap);

  assert.equal(consumer.sources.length, 1);
  assert.equal(consumer.sources[0], '0');

  var i = 0;
  consumer.eachMapping(function (m) {
    i++;
    assert.equal(m.name, '1');
  });
  assert.equal(i, 1);
});

test('non-normalized sourceRoot (from issue #227)', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['index.js'],
    names: [],
    mappings: ';;AAAA,IAAI,OAAO,MAAP',
    file: 'index.js',
    sourceRoot: './src/',
    sourcesContent: ['var name = "Mark"\n'],
  });
  assert.equal(consumer.sourceRoot, 'src/', 'sourceRoot was normalized');
  // Before the fix, this threw an exception.
  consumer.sourceContentFor(consumer.sources[0]);
});

test('webpack URL resolution', () => {
  var map = {
    version: 3,
    sources: ['webpack:///webpack/bootstrap 67e184f9679733298d44'],
    names: [],
    mappings: 'CAAS',
    file: 'static/js/manifest.b7cf97680f7a50fa150f.js',
    sourceRoot: '',
  };
  var consumer = new SourceMapConsumer(map);

  assert.equal(consumer.sources.length, 1);
  assert.equal(
    consumer.sources[0],
    'webpack:///webpack/bootstrap 67e184f9679733298d44'
  );
});

test('webpack URL resolution with sourceMapURL', () => {
  var map = {
    version: 3,
    sources: ['webpack:///webpack/bootstrap 67e184f9679733298d44'],
    names: [],
    mappings: 'CAAS',
    file: 'static/js/manifest.b7cf97680f7a50fa150f.js',
    sourceRoot: '',
  };
  var consumer = new SourceMapConsumer(map, 'http://www.example.com/q.js.map');

  assert.equal(consumer.sources.length, 1);
  assert.equal(
    consumer.sources[0],
    'webpack:///webpack/bootstrap 67e184f9679733298d44'
  );
});

test('relative webpack URL resolution with sourceMapURL', () => {
  var map = {
    version: 3,
    sources: ['webpack/bootstrap.js'],
    names: [],
    mappings: 'CAAS',
    file: 'static/js/manifest.b7cf97680f7a50fa150f.js',
    sourceRoot: 'webpack:///',
  };
  var consumer = new SourceMapConsumer(map, 'http://www.example.com/q.js.map');

  assert.equal(consumer.sources.length, 1);
  assert.equal(consumer.sources[0], 'webpack:///webpack/bootstrap.js');
});

test('basic URL resolution with sourceMapURL', () => {
  var map = {
    version: 3,
    sources: ['something.js'],
    names: [],
    mappings: 'CAAS',
    file: 'static/js/manifest.b7cf97680f7a50fa150f.js',
    sourceRoot: 'src',
  };
  var consumer = new SourceMapConsumer(
    map,
    'http://www.example.com/x/q.js.map'
  );

  assert.equal(consumer.sources.length, 1);
  assert.equal(
    consumer.sources[0],
    'http://www.example.com/x/src/something.js'
  );
});

test('absolute sourceURL resolution with sourceMapURL', () => {
  var map = {
    version: 3,
    sources: ['something.js'],
    names: [],
    mappings: 'CAAS',
    file: 'static/js/manifest.b7cf97680f7a50fa150f.js',
    sourceRoot: 'http://www.example.com/src',
  };
  var consumer = new SourceMapConsumer(
    map,
    'http://www.example.com/x/q.js.map'
  );

  assert.equal(consumer.sources.length, 1);
  assert.equal(consumer.sources[0], 'http://www.example.com/src/something.js');
});

test('BasicSourceMapConsumer accepts a JSON string directly', () => {
  var map = new BasicSourceMapConsumer(JSON.stringify(util.testMap));
  assert.equal(map.sources.length, 2);
});

test('BasicSourceMapConsumer throws on unsupported version', () => {
  assert.throws(
    () =>
      new BasicSourceMapConsumer({
        version: 2,
        sources: ['a.js'],
        names: [],
        mappings: '',
      }),
    /Unsupported version: 2/
  );
});

test('IndexedSourceMapConsumer accepts a JSON string directly', () => {
  var map = new IndexedSourceMapConsumer(JSON.stringify(util.indexedTestMap));
  assert.equal(map.sources.length, 2);
});

function indexMapWithFile(fields) {
  return Object.assign(
    {
      version: 3,
      sections: [
        {
          offset: { line: 0, column: 0 },
          map: { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' },
        },
      ],
    },
    fields
  );
}

// Index maps didn't read `file` at all, so it was always undefined. Changing
// that to null for a map without one would change what callers get for valid
// maps, such as a destructuring default: `var { file = 'out.js' } = consumer`.
test('IndexedSourceMapConsumer#file stays undefined without a `file`', () => {
  var consumer = new SourceMapConsumer(indexMapWithFile({}));
  assert.strictEqual(consumer.file, undefined);
  assert.ok(!Object.prototype.hasOwnProperty.call(consumer, 'file'));
});

test('IndexedSourceMapConsumer#file is null for a `file` that is not a string', () => {
  assert.strictEqual(
    new SourceMapConsumer(indexMapWithFile({ file: 42 })).file,
    null
  );
  assert.strictEqual(
    new SourceMapConsumer(indexMapWithFile({ file: null })).file,
    null
  );
});

test('IndexedSourceMapConsumer throws on unsupported version', () => {
  assert.throws(
    () =>
      new IndexedSourceMapConsumer({
        version: 2,
        sections: [],
      }),
    /Unsupported version: 2/
  );
});

test('BasicSourceMapConsumer sorts a 2-segment line whose generated columns are out of order', () => {
  var map = unsortedSegmentMap([5, 2]);
  var consumer = new SourceMapConsumer(map);
  assert.deepStrictEqual(sortedColumns(consumer), [2, 5]);
});

test('BasicSourceMapConsumer sorts a small line (n<20) whose generated columns are out of order', () => {
  var unsorted = [10, 2, 7, 1, 9, 3, 8, 4, 6, 5];
  var map = unsortedSegmentMap(unsorted);
  var consumer = new SourceMapConsumer(map);
  assert.deepStrictEqual(
    sortedColumns(consumer),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
  );
});

test('BasicSourceMapConsumer sorts a large line (n>=20) whose generated columns are out of order', () => {
  var unsorted = [];
  for (var i = 30; i >= 1; i--) unsorted.push(i);
  var map = unsortedSegmentMap(unsorted);
  var consumer = new SourceMapConsumer(map);
  var expected = [];
  for (var j = 1; j <= 30; j++) expected.push(j);
  assert.deepStrictEqual(sortedColumns(consumer), expected);
});

// Encodes lines of [generated column, source, original line, original column]
// segments, all absolute and 0-based.
function encodeSegmentLines(lines) {
  var previousSource = 0;
  var previousLine = 0;
  var previousColumn = 0;
  return lines
    .map(function (segments) {
      var previousGenerated = 0;
      return segments
        .map(function (s) {
          var out =
            encodeVLQ(s[0] - previousGenerated) +
            encodeVLQ(s[1] - previousSource) +
            encodeVLQ(s[2] - previousLine) +
            encodeVLQ(s[3] - previousColumn);
          previousGenerated = s[0];
          previousSource = s[1];
          previousLine = s[2];
          previousColumn = s[3];
          return out;
        })
        .join(',');
    })
    .join(';');
}

test('BasicSourceMapConsumer sorts a line and keeps the order of mappings at a repeated generated column', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js', 'b.js'],
    names: [],
    mappings: encodeSegmentLines([
      // A decreasing column.
      [
        [5, 0, 0, 0],
        [2, 0, 1, 0],
      ],
      // Column 3 three times, then a later column.
      [
        [3, 1, 0, 0],
        [3, 0, 2, 0],
        [3, 0, 0, 0],
        [7, 0, 0, 0],
      ],
    ]),
  });
  assert.deepStrictEqual(
    consumer._generatedMappings.map(function (m) {
      return [m.generatedLine, m.generatedColumn, m.source, m.originalLine];
    }),
    [
      [1, 2, 0, 2],
      [1, 5, 0, 1],
      // Same column: as in `mappings`.
      [2, 3, 1, 1],
      [2, 3, 0, 3],
      [2, 3, 0, 1],
      [2, 7, 0, 1],
    ]
  );
});

test('BasicSourceMapConsumer sorts originalMappings when generated and original orders disagree', () => {
  // Segment 1: genCol=0, srcIdx=0, origLineDelta=10 (→ origLine 11), origCol=0
  // Segment 2: genColDelta=5, srcIdxDelta=0, origLineDelta=-5 (→ origLine 6), origCol=0
  var seg1 = encodeVLQ(0) + encodeVLQ(0) + encodeVLQ(10) + encodeVLQ(0);
  var seg2 = encodeVLQ(5) + encodeVLQ(0) + encodeVLQ(-5) + encodeVLQ(0);
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['x.js'],
    names: [],
    mappings: seg1 + ',' + seg2,
  });

  var lines = [];
  consumer.eachMapping(
    function (m) {
      lines.push(m.originalLine);
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
  assert.deepStrictEqual(lines, [6, 11]);
});

test('IndexedSourceMapConsumer sorts per-source originalMappings when bucket is out of order', () => {
  var seg1 = encodeVLQ(0) + encodeVLQ(0) + encodeVLQ(10) + encodeVLQ(0);
  var seg2 = encodeVLQ(5) + encodeVLQ(0) + encodeVLQ(-5) + encodeVLQ(0);
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['x.js'],
          names: [],
          mappings: seg1 + ',' + seg2,
        },
      },
    ],
  });

  var lines = [];
  consumer.eachMapping(
    function (m) {
      lines.push(m.originalLine);
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
  assert.deepStrictEqual(lines, [6, 11]);
});

test('BasicSourceMapConsumer.fromSourceMap handles source-less mappings', () => {
  var smg = new SourceMapGenerator({ file: 'foo.js' });
  // Case-1 mapping per _validateMapping: only generated position.
  smg.addMapping({ generated: { line: 1, column: 0 } });
  smg.addMapping({
    source: 'x.js',
    original: { line: 1, column: 0 },
    generated: { line: 1, column: 5 },
  });

  var smc = SourceMapConsumer.fromSourceMap(smg);
  // Source-less mapping survives the round-trip with source/name null.
  var lines = [];
  smc.eachMapping(function (m) {
    lines.push({ gc: m.generatedColumn, src: m.source, name: m.name });
  });
  assert.deepStrictEqual(lines, [
    { gc: 0, src: null, name: null },
    { gc: 5, src: 'x.js', name: null },
  ]);
});

test('BasicSourceMapConsumer.fromSourceMap sorts per-source originalMappings when bucket is out of order', () => {
  var smg = new SourceMapGenerator({ file: 'foo.js' });
  smg.addMapping({
    source: 'x.js',
    original: { line: 11, column: 0 },
    generated: { line: 1, column: 0 },
  });
  smg.addMapping({
    source: 'x.js',
    original: { line: 6, column: 0 },
    generated: { line: 1, column: 5 },
  });

  var consumer = SourceMapConsumer.fromSourceMap(smg);
  var lines = [];
  consumer.eachMapping(
    function (m) {
      lines.push(m.originalLine);
    },
    null,
    SourceMapConsumer.ORIGINAL_ORDER
  );
  assert.deepStrictEqual(lines, [6, 11]);
});

test('_charIsMappingSeparator returns true for ; and , and false otherwise', () => {
  var consumer = new SourceMapConsumer(util.testMap);
  assert.strictEqual(consumer._charIsMappingSeparator('a;b', 1), true);
  assert.strictEqual(consumer._charIsMappingSeparator('a,b', 1), true);
  assert.strictEqual(consumer._charIsMappingSeparator('abc', 1), false);
  assert.strictEqual(consumer._charIsMappingSeparator('', 0), false);
});

test('sourceContentFor returnNullOnMissing on basic source map', () => {
  var map = new SourceMapConsumer(util.testMapWithSourcesContent);

  assert.equal(
    map.sourceContentFor('one.js', true),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(map.sourceContentFor('', true), null);
  assert.equal(map.sourceContentFor('/the/root/three.js', true), null);
  assert.equal(map.sourceContentFor('three.js', true), null);
});

test('sourceContentFor returnNullOnMissing on basic source map with relative sources', () => {
  var map = new SourceMapConsumer(util.testMapRelativeSources);

  assert.equal(
    map.sourceContentFor('one.js', true),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(map.sourceContentFor('', true), null);
  assert.equal(map.sourceContentFor('/the/root/three.js', true), null);
  assert.equal(map.sourceContentFor('three.js', true), null);
});

test('sourceContentFor returnNullOnMissing on indexed source map', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);

  assert.equal(
    map.sourceContentFor('one.js', true),
    ' ONE.foo = function (bar) {\n   return baz(bar);\n };'
  );
  assert.equal(map.sourceContentFor('', true), null);
  assert.equal(map.sourceContentFor('/the/root/three.js', true), null);
  assert.equal(map.sourceContentFor('three.js', true), null);
});

function indexMapOf(maps) {
  return {
    version: 3,
    sections: maps.map(function (map, i) {
      return { offset: { line: i, column: 0 }, map: map };
    }),
  };
}

var mapWithContent = {
  version: 3,
  sources: ['a.js'],
  sourcesContent: ['A'],
  names: [],
  mappings: 'AAAA',
};

// IndexedSourceMapConsumer#sourceContentFor() used to throw for a source in
// the map without content, unless asked to return null.
// BasicSourceMapConsumer's returns null for it.
test('sourceContentFor on an indexed source map gives null for a source without content', () => {
  [
    // No sourcesContent.
    { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
    // A null entry.
    {
      version: 3,
      sources: ['b.js'],
      sourcesContent: [null],
      names: [],
      mappings: 'AAAA',
    },
    // A source without mappings.
    {
      version: 3,
      sources: ['c.js', 'b.js'],
      sourcesContent: ['C', null],
      names: [],
      mappings: 'AAAA',
    },
  ].forEach(function (map) {
    var consumer = new SourceMapConsumer(indexMapOf([mapWithContent, map]));
    assert.strictEqual(consumer.sourceContentFor('b.js'), null);
    var nested = new SourceMapConsumer(
      indexMapOf([mapWithContent, indexMapOf([map])])
    );
    assert.strictEqual(nested.sourceContentFor('b.js'), null);
  });
});

test('sourceContentFor on an indexed source map gives null for every source without content, by its name in `sources`', () => {
  var withoutContent = {
    version: 3,
    sourceRoot: 'src',
    sources: ['b.js'],
    names: [],
    mappings: 'AAAA',
  };
  [undefined, 'https://example.com/js/out.js.map'].forEach(function (url) {
    var consumer = new SourceMapConsumer(
      indexMapOf([mapWithContent, withoutContent]),
      url
    );
    consumer.sources.forEach(function (source) {
      assert.strictEqual(
        consumer.sourceContentFor(source),
        consumer.sourceContentFor(source, true)
      );
    });
    assert.strictEqual(consumer.sourceContentFor(consumer.sources[1]), null);
  });
});

// BasicSourceMapConsumer#sourceContentFor() also finds a source by two more
// names when the sourceRoot is a URL: a file:// URL for a file: sourceRoot,
// and a name without the leading "/" for a sourceRoot without a path.
test('sourceContentFor on an indexed source map gives null for a source without content under any name', () => {
  [
    {
      sourceRoot: 'http://example.com/',
      sources: ['/a.js'],
      query: 'a.js',
    },
    {
      sourceRoot: 'file:///root',
      sources: ['/elsewhere/a.js'],
      query: 'file:///elsewhere/a.js',
    },
  ].forEach(function (c) {
    // A section with another source, to nest the map in.
    var otherSource = {
      version: 3,
      sources: ['other.js'],
      sourcesContent: ['O'],
      names: [],
      mappings: 'AAAA',
    };
    [null, undefined].forEach(function (content) {
      var map = {
        version: 3,
        sourceRoot: c.sourceRoot,
        sources: c.sources,
        names: [],
        mappings: '',
      };
      if (content === null) {
        map.sourcesContent = [null];
      }
      var withContent = Object.assign({}, map, { sourcesContent: ['X'] });
      assert.strictEqual(
        new SourceMapConsumer(map).sourceContentFor(c.query),
        null
      );
      assert.strictEqual(
        new SourceMapConsumer(indexMapOf([withContent])).sourceContentFor(
          c.query
        ),
        'X'
      );
      assert.strictEqual(
        new SourceMapConsumer(indexMapOf([map])).sourceContentFor(c.query),
        null
      );
      assert.strictEqual(
        new SourceMapConsumer(
          indexMapOf([otherSource, indexMapOf([map])])
        ).sourceContentFor(c.query),
        null
      );
    });
  });
});

test('sourceContentFor on an indexed source map takes the content from any section with the source', () => {
  var withoutContent = {
    version: 3,
    sources: ['a.js'],
    sourcesContent: [null],
    names: [],
    mappings: 'AAAA',
  };
  assert.strictEqual(
    new SourceMapConsumer(
      indexMapOf([withoutContent, mapWithContent])
    ).sourceContentFor('a.js'),
    'A'
  );
});

test('sourceContentFor on an indexed source map throws the same error for a source that is not a string', () => {
  var consumer = new SourceMapConsumer(
    indexMapOf([
      {
        version: 3,
        sourceRoot: 'src',
        sources: ['a.js'],
        names: [],
        mappings: '',
      },
    ])
  );
  assert.throws(function () {
    consumer.sourceContentFor(null);
  }, /^Error: "null" is not in the SourceMap\.$/);
});

test('sourceContentFor on an indexed source map still throws for a source that is not in it', () => {
  var withoutContent = {
    version: 3,
    sources: ['b.js'],
    names: [],
    mappings: 'AAAA',
  };
  // BasicSourceMapConsumer returns null for any source when the map has no
  // sourcesContent. An indexed map still throws when no section has the
  // source, even if a section has no sourcesContent.
  [
    indexMapOf([mapWithContent, withoutContent]),
    indexMapOf([mapWithContent, indexMapOf([withoutContent])]),
    indexMapOf([withoutContent]),
  ].forEach(function (map) {
    var consumer = new SourceMapConsumer(map);
    assert.throws(function () {
      consumer.sourceContentFor('nope.js');
    }, /"nope.js" is not in the SourceMap/);
    assert.strictEqual(consumer.sourceContentFor('nope.js', true), null);
  });
});

test('sourceContentFor on an indexed source map does not parse the mappings', () => {
  var consumer = new SourceMapConsumer(
    indexMapOf([
      mapWithContent,
      { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
    ])
  );
  assert.strictEqual(consumer.sourceContentFor('b.js'), null);
  assert.throws(function () {
    consumer.sourceContentFor('nope.js');
  });
  assert.strictEqual(consumer.__generatedMappings, null);
  consumer._sections.forEach(function (section) {
    assert.strictEqual(section.consumer.__generatedMappings, null);
  });
});

test('eachMapping throws on unknown order', () => {
  var map = new SourceMapConsumer(util.testMap);
  assert.throws(
    () => map.eachMapping(() => {}, null, 'NOPE'),
    /Unknown order of iteration/
  );
});

test('originalPositionFor rejects non-positive line and negative column', () => {
  var map = new SourceMapConsumer(util.testMap);
  assert.throws(
    () => map.originalPositionFor({ line: 0, column: 0 }),
    /Line must be greater than or equal to 1/
  );
  assert.throws(
    () => map.originalPositionFor({ line: 1, column: -1 }),
    /Column must be greater than or equal to 0/
  );
});

test('generatedPositionFor returns nulls for unknown source', () => {
  var map = new SourceMapConsumer(util.testMap);
  var pos = map.generatedPositionFor({
    source: 'no-such-source.js',
    line: 1,
    column: 0,
  });
  assert.equal(pos.line, null);
  assert.equal(pos.column, null);
  assert.equal(pos.lastColumn, null);
});

test('sourceContentFor resolves file:// URIs back to known sources', () => {
  // sourceRoot is a file:// URL but the source's absolute path lives outside
  // it. Looking up by `file://<absolute-path>` should still find the content
  // by stripping the `file://` prefix.
  var map = new SourceMapConsumer({
    version: 3,
    file: 'min.js',
    sourceRoot: 'file:///the/root',
    sources: ['/elsewhere/one.js'],
    sourcesContent: ['ONE_CONTENT'],
    names: [],
    mappings: 'CAAC',
  });
  assert.equal(map.sourceContentFor('file:///elsewhere/one.js'), 'ONE_CONTENT');
});

test('IndexedSourceMapConsumer.hasContentsOfAllSources walks sections', () => {
  var withContent = new SourceMapConsumer(util.indexedTestMap);
  assert.ok(withContent.hasContentsOfAllSources());

  // Strip sourcesContent from one section to force the false branch.
  var partial = JSON.parse(JSON.stringify(util.indexedTestMap));
  delete partial.sections[1].map.sourcesContent;
  var withoutAll = new SourceMapConsumer(partial);
  assert.ok(!withoutAll.hasContentsOfAllSources());
});

test('IndexedSourceMapConsumer.originalPositionFor returns nulls when needle is below all sections', () => {
  // Build an indexed map whose first section starts at generatedLine 5
  // so that line 1 falls below every section.
  var shifted = JSON.parse(JSON.stringify(util.indexedTestMap));
  shifted.sections[0].offset.line = 4;
  shifted.sections[1].offset.line = 5;
  var map = new SourceMapConsumer(shifted);

  var pos = map.originalPositionFor({ line: 1, column: 0 });
  assert.equal(pos.source, null);
  assert.equal(pos.line, null);
  assert.equal(pos.column, null);
  assert.equal(pos.name, null);
});

test('IndexedSourceMapConsumer.generatedPositionFor returns nulls when source is in no section', () => {
  var map = new SourceMapConsumer(util.indexedTestMap);
  var pos = map.generatedPositionFor({
    source: 'no-such-source.js',
    line: 1,
    column: 0,
  });
  assert.equal(pos.line, null);
  assert.equal(pos.column, null);
});

test('SourceMapConsumer.prototype._parseMappings must be implemented by subclasses', () => {
  assert.throws(
    () => SourceMapConsumer.prototype._parseMappings.call({}, '', null),
    /Subclasses must implement _parseMappings/
  );
});

test('ignoreList is empty when the map has none', () => {
  assert.deepEqual(new SourceMapConsumer(util.testMap).ignoreList, []);
  assert.deepEqual(new SourceMapConsumer(util.indexedTestMap).ignoreList, []);
});

test('ignoreList of an indexed map covers the sources of every section', () => {
  function section(line, map) {
    return {
      offset: { line: line, column: 0 },
      map: Object.assign({ version: 3, names: [], mappings: '' }, map),
    };
  }
  var map = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, { sources: ['a.js', 'vendor-1.js'], ignoreList: [1] }),
      section(1, {
        sources: ['b.js', 'vendor-2.js'],
        x_google_ignoreList: [1],
      }),
      section(2, { sources: ['c.js'] }),
      section(3, {
        sections: [
          section(0, { sources: ['vendor-3.js', 'd.js'], ignoreList: [0] }),
        ],
      }),
    ],
  });
  assert.deepEqual(map.sources, [
    'a.js',
    'vendor-1.js',
    'b.js',
    'vendor-2.js',
    'c.js',
    'vendor-3.js',
    'd.js',
  ]);
  assert.deepEqual(map.ignoreList, [1, 3, 5]);
});

test('ignoreList survives SourceMapConsumer.fromSourceMap', () => {
  var generator = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer({
      version: 3,
      sources: ['app.js', 'vendor.js'],
      names: [],
      mappings: 'AAAA,CCAA',
      ignoreList: [1],
    })
  );
  var consumer = SourceMapConsumer.fromSourceMap(generator);
  assert.deepEqual(consumer.sources, ['app.js', 'vendor.js']);
  assert.deepEqual(consumer.ignoreList, [1]);
});

test('ignoreList does not change the input list', () => {
  var input = [2, 0, 2];
  var map = new SourceMapConsumer({
    version: 3,
    sources: ['a.js', 'b.js', 'c.js'],
    names: [],
    mappings: '',
    ignoreList: input,
  });
  assert.deepEqual(map.ignoreList, [0, 2]);
  assert.deepEqual(input, [2, 0, 2]);
});

test('ignoreList of an indexed map keeps a flag per section for a repeated source', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['x.js'],
          names: [],
          mappings: 'AAAA',
          ignoreList: [0],
        },
      },
      {
        offset: { line: 1, column: 0 },
        map: { version: 3, sources: ['x.js'], names: [], mappings: 'AAAA' },
      },
    ],
  });
  assert.deepEqual(map.sources, ['x.js', 'x.js']);
  assert.deepEqual(map.ignoreList, [0]);
});

test('SourceMapConsumer.fromSourceMap accepts a generator without ignoreList support', () => {
  // Such as one from a version of source-map-js before ignoreList.
  var generator = new SourceMapGenerator();
  generator.addMapping({
    source: 'a.js',
    original: { line: 1, column: 0 },
    generated: { line: 1, column: 0 },
  });
  generator._generateIgnoreList = undefined;
  assert.deepEqual(SourceMapConsumer.fromSourceMap(generator).ignoreList, []);
});

test('the original-order index is built only when a reverse lookup needs it', () => {
  var consumer = new SourceMapConsumer(util.testMap);
  consumer.originalPositionFor({ line: 1, column: 0 });
  assert.strictEqual(consumer.__originalMappings, null);

  consumer.generatedPositionFor({ source: 'one.js', line: 1, column: 0 });
  assert.ok(Array.isArray(consumer.__originalMappings));
  assert.ok(
    consumer._generatedMappings.indexOf(consumer._originalMappings[0]) >= 0
  );
});

test('a negative source index throws on the first lookup', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a'],
    names: [],
    mappings: 'ADAA',
  });
  assert.throws(
    () => consumer.originalPositionFor({ line: 2, column: 0 }),
    (error) =>
      error instanceof TypeError && /reading 'push'/.test(error.message)
  );
});

test('a lookup throws the errors of an invalid mappings string', () => {
  function lookup(mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: ['n'],
      mappings: mappings,
    });
    return function () {
      consumer.originalPositionFor({ line: 1, column: 0 });
    };
  }
  // A separator in the middle of a value ('g' has the continuation bit).
  assert.throws(lookup('AAAg,A'), {
    message: 'Invalid base64 digit: ,',
  });
  assert.throws(lookup('AAAg;A'), {
    message: 'Invalid base64 digit: ;',
  });
  assert.throws(lookup('AAAA,A!'), { message: 'Invalid base64 digit: !' });
  // A value cut off by the end of the string.
  assert.throws(lookup('AAAg'), {
    message: 'Expected more digits in base 64 VLQ value.',
  });
  assert.throws(lookup('AA'), {
    message: 'Found a source, but no line and column',
  });
  assert.throws(lookup('AAA'), {
    message: 'Found a source and line, but no column',
  });
  // The segment has to decode without error before its length is checked.
  assert.throws(lookup('A!'), { message: 'Invalid base64 digit: !' });
  assert.throws(lookup('Ag'), {
    message: 'Expected more digits in base 64 VLQ value.',
  });
});

test('a segment with more than five values ignores the extra ones', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: ['n0', 'n1'],
    // The first segment has a sixth value, 1. The second segment's name
    // delta is 1, so its name is n1 only if the sixth value was ignored.
    mappings: 'AAAAAC,CAAAC',
  });
  assert.deepStrictEqual(consumer.originalPositionFor({ line: 1, column: 0 }), {
    source: 'a.js',
    line: 1,
    column: 0,
    name: 'n0',
  });
  assert.deepStrictEqual(consumer.originalPositionFor({ line: 1, column: 1 }), {
    source: 'a.js',
    line: 1,
    column: 0,
    name: 'n1',
  });
});

test('empty segments are skipped', () => {
  // Leniency beyond ECMA-426, which doesn't allow them: some maps have a
  // stray comma, and they load with all their mappings.
  function decode(mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: mappings,
    });
    var result = [];
    consumer.eachMapping(function (m) {
      result.push([
        m.generatedLine,
        m.generatedColumn,
        m.originalLine,
        m.originalColumn,
      ]);
    });
    return result;
  }
  var expected = [
    [1, 0, 1, 0],
    [1, 1, 1, 1],
    [2, 0, 2, 1],
  ];
  assert.deepStrictEqual(decode('AAAA,CAAC;AACA'), expected);
  [
    'AAAA,,CAAC;AACA',
    'AAAA,,,CAAC;AACA',
    ',AAAA,CAAC;AACA',
    'AAAA,CAAC,;AACA',
    'AAAA,CAAC;,AACA',
    'AAAA,CAAC;AACA,',
  ].forEach(function (mappings) {
    assert.deepStrictEqual(decode(mappings), expected, mappings);
  });
});

test('a source with "//" in its path is found with a single slash', () => {
  // `sources` has 'a/b.js' for it, so callers look it up by that string.
  function check(consumer, source) {
    assert.deepStrictEqual(
      consumer.generatedPositionFor({ source: source, line: 1, column: 0 }),
      { line: 1, column: 2, lastColumn: null },
      source
    );
    assert.deepStrictEqual(
      consumer.allGeneratedPositionsFor({ source: source, line: 1 }),
      [{ line: 1, column: 2, lastColumn: null }],
      source
    );
    assert.strictEqual(consumer.sourceContentFor(source), 'content', source);
  }
  [
    [undefined, undefined, 'a/b.js'],
    ['src', undefined, 'src/a/b.js'],
    ['http://x.com/src', undefined, 'http://x.com/src/a/b.js'],
    [undefined, 'http://x.com/js/out.js.map', 'http://x.com/js/a/b.js'],
  ].forEach(function (testCase) {
    var map = {
      version: 3,
      sourceRoot: testCase[0],
      sources: ['a//b.js'],
      sourcesContent: ['content'],
      names: [],
      mappings: 'EAAA',
    };
    check(new SourceMapConsumer(map, testCase[1]), testCase[2]);
    check(
      new SourceMapConsumer(
        {
          version: 3,
          sections: [{ offset: { line: 0, column: 0 }, map: map }],
        },
        testCase[1]
      ),
      testCase[2]
    );
  });
});

test('a mappings value that is not a string throws the TypeError it always did', () => {
  [['AAAA'], Buffer.from('AAAA')].forEach(function (mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: mappings,
    });
    assert.throws(
      function () {
        consumer.originalPositionFor({ line: 1, column: 0 });
      },
      { name: 'TypeError', message: 'aStr.charAt is not a function' }
    );
  });
});

test('lookups throw the same errors for missing or out-of-range arguments', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA;AACA',
  });
  function required(name) {
    return { name: 'Error', message: '"' + name + '" is a required argument.' };
  }
  assert.throws(
    () => consumer.originalPositionFor({ column: 0 }),
    required('line')
  );
  assert.throws(
    () => consumer.originalPositionFor({ line: 1 }),
    required('column')
  );
  assert.throws(
    () => consumer.generatedPositionFor({ line: 1, column: 0 }),
    required('source')
  );
  assert.throws(
    () => consumer.generatedPositionFor({ source: 'a.js', column: 0 }),
    required('line')
  );
  assert.throws(
    () => consumer.generatedPositionFor({ source: 'a.js', line: 1 }),
    required('column')
  );
  // An unknown source returns before line and column are read.
  assert.deepStrictEqual(consumer.generatedPositionFor({ source: 'b.js' }), {
    line: null,
    column: null,
    lastColumn: null,
  });
  assert.throws(
    () => consumer.generatedPositionFor({ source: 'a.js', line: 0, column: 0 }),
    {
      name: 'TypeError',
      message: 'Line must be greater than or equal to 1, got 0',
    }
  );
  assert.throws(
    () =>
      consumer.generatedPositionFor({ source: 'a.js', line: 1, column: -1 }),
    {
      name: 'TypeError',
      message: 'Column must be greater than or equal to 0, got -1',
    }
  );
  assert.throws(
    () => consumer.allGeneratedPositionsFor({ source: 'a.js' }),
    required('line')
  );
  assert.throws(
    () => consumer.allGeneratedPositionsFor({ line: 1 }),
    required('source')
  );
  // Here too, an unknown source returns before the line is checked.
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'b.js', line: 0 }),
    []
  );
});

test('_findMapping() keeps working for code outside the library', () => {
  var libUtil = require('../lib/util');
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA;AACA',
  });
  function find(line, column) {
    return consumer._findMapping(
      { generatedLine: line, generatedColumn: column },
      consumer._generatedMappings,
      'generatedLine',
      'generatedColumn',
      libUtil.compareByGeneratedPositionsDeflated,
      SourceMapConsumer.GREATEST_LOWER_BOUND
    );
  }
  assert.strictEqual(find(2, 5), 1);
  assert.throws(() => find(0, 0), {
    name: 'TypeError',
    message: 'Line must be greater than or equal to 1, got 0',
  });
  assert.throws(() => find(1, -1), {
    name: 'TypeError',
    message: 'Column must be greater than or equal to 0, got -1',
  });
});

test('allGeneratedPositionsFor returns every mapping at the same original position', () => {
  // Four generated columns map to a.js 1:0, so the search lands on one of
  // them and has to step back to the first.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA,CAAA,CAAA,CAAA;AACA',
  });
  var all = [0, 1, 2, 3].map(function (column) {
    return { line: 1, column: column, lastColumn: null };
  });
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1, column: 0 }),
    all
  );
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
    all
  );
});

test('a source index past the sources fails only where it is used', () => {
  // The second mapping's source index is 100000, with one source. (Parsing
  // pads up to such an index as it always did, so an index too big for an
  // array still throws RangeError on the first lookup; that needs gigabytes,
  // so it isn't tested here.)
  var mappings = 'AAAA,C' + encodeVLQ(100000) + 'AA';
  function consumer() {
    return new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: mappings,
    });
  }
  assert.deepStrictEqual(
    consumer().originalPositionFor({ line: 1, column: 0 }),
    {
      source: 'a.js',
      line: 1,
      column: 0,
      name: null,
    }
  );
  assert.throws(() => consumer().originalPositionFor({ line: 1, column: 1 }), {
    message: 'No element indexed by 100000',
  });
  assert.deepStrictEqual(
    consumer().generatedPositionFor({ source: 'a.js', line: 1, column: 0 }),
    { line: 1, column: 0, lastColumn: null }
  );
});

test('lookups return the source URLs that sources lists', () => {
  var consumer = new SourceMapConsumer(
    {
      version: 3,
      sources: ['a.js', '../b.js', '/c.js'],
      sourceRoot: 'src',
      names: [],
      mappings: 'AAAA,CCAA,CCAA',
    },
    'http://example.com/maps/app.js.map'
  );
  var sources = consumer.sources;
  for (var column = 0; column < 3; column++) {
    assert.strictEqual(
      consumer.originalPositionFor({ line: 1, column: column }).source,
      sources[column]
    );
  }
  var seen = [];
  consumer.eachMapping(function (m) {
    seen.push(m.source);
  });
  assert.deepStrictEqual(seen, sources);
});

test('lookups follow a sourceRoot reassigned after construction', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    sourceRoot: 'http://x/',
    names: [],
    mappings: 'AAAA',
  });
  assert.strictEqual(
    consumer.originalPositionFor({ line: 1, column: 0 }).source,
    'http://x/a.js'
  );
  consumer.sourceRoot = 'http://other/';
  assert.strictEqual(
    consumer.originalPositionFor({ line: 1, column: 0 }).source,
    'http://other/a.js'
  );
  var seen = [];
  consumer.eachMapping(function (m) {
    seen.push(m.source);
  });
  assert.deepStrictEqual(seen, ['http://other/a.js']);
  assert.deepStrictEqual(consumer.sources, ['http://x/a.js']);
});

test('originalPositionFor returns the last of several mappings at the same generated position', () => {
  // Line 1: column 0, then three mappings at column 5 whose original lines
  // are 2, 3 and 4.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA,KACA,AACA,AACA',
  });
  assert.deepStrictEqual(
    consumer._generatedMappings.map(function (m) {
      return [m.generatedColumn, m.originalLine];
    }),
    [
      [0, 1],
      [5, 2],
      [5, 3],
      [5, 4],
    ]
  );
  var GLB = SourceMapConsumer.GREATEST_LOWER_BOUND;
  var LUB = SourceMapConsumer.LEAST_UPPER_BOUND;
  [
    { line: 1, column: 5, bias: GLB },
    { line: 1, column: 5, bias: LUB },
    { line: 1, column: 7, bias: GLB },
    { line: 1, column: 3, bias: LUB },
  ].forEach(function (query) {
    assert.deepStrictEqual(consumer.originalPositionFor(query), {
      source: 'a.js',
      line: 4,
      column: 0,
      name: null,
    });
  });
});

test('originalPositionFor finds a rule that follows one added by a PostCSS plugin', () => {
  // PostCSS 8.5.35 for `.a{color:red}.b{color:blue}` in a.css, with a plugin
  // that adds the `.x` rule. The end of `.x` and the start of `.a` are both
  // mapped at column 9.
  var css = '.x{top:0}.a{color:red}.b{color:blue}';
  var map = {
    version: 3,
    sources: ['<no source>', 'a.css'],
    names: [],
    mappings: 'AAAA,GAAA,MAAA,ACAA,GAAG,SAAS,CAAC,GAAG,UAAU',
    file: 'b.css',
  };
  var copy = SourceMapGenerator.fromSourceMap(new SourceMapConsumer(map));
  [
    new SourceMapConsumer(map),
    new SourceMapConsumer(copy.toJSON()),
    SourceMapConsumer.fromSourceMap(copy),
  ].forEach(function (consumer) {
    assert.deepStrictEqual(
      consumer.originalPositionFor({ line: 1, column: css.indexOf('.a') }),
      { source: 'a.css', line: 1, column: 0, name: null }
    );
  });
});

test('originalPositionFor returns the last of several mappings that has an original position', () => {
  // css-tree 3.2.1 for this CSS in a.css. It maps the end of the first at-rule
  // after the start of the second one, both at column 23, and that mapping has
  // no original position.
  var css = '@media print{.a{top:0}}@media screen{.b{top:0}}';
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.css'],
    names: [],
    mappings: 'AAAA,A,aAAa,E,CAAG,OAAO,A,cAAc,E,CAAG,O',
  });
  var expected = { source: 'a.css', line: 1, column: 23, name: null };
  assert.strictEqual(css.lastIndexOf('@media'), 23);
  [
    { line: 1, column: 23 },
    { line: 1, column: 30 },
    { line: 1, column: 23, bias: SourceMapConsumer.LEAST_UPPER_BOUND },
  ].forEach(function (needle) {
    assert.deepStrictEqual(consumer.originalPositionFor(needle), expected);
  });

  // None of the mappings at column 2 has an original position.
  consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.css'],
    names: [],
    mappings: 'AAAA,E,A,A',
  });
  assert.deepStrictEqual(consumer.originalPositionFor({ line: 1, column: 2 }), {
    source: null,
    line: null,
    column: null,
    name: null,
  });
});

test('originalPositionFor skips a mapping with a source index outside the sources for another one at the same position', () => {
  var LUB = SourceMapConsumer.LEAST_UPPER_BOUND;
  function lookups(mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: mappings,
    });
    return [
      { line: 1, column: 2 },
      { line: 1, column: 3 },
      { line: 1, column: 0, bias: LUB },
    ].map(function (needle) {
      return consumer.originalPositionFor(needle);
    });
  }
  var expected = { source: 'a.js', line: 1, column: 0, name: null };
  // Source index 0, then 1, with one source. In the second map a mapping
  // without a source follows.
  ['EAAA,ACAA', 'EAAA,ACAA,A'].forEach(function (mappings) {
    assert.deepStrictEqual(lookups(mappings), [expected, expected, expected]);
  });
  // With no other mapping at the position, the lookup throws as before.
  ['ECAA', 'E,ACAA'].forEach(function (mappings) {
    assert.throws(() => lookups(mappings), {
      message: 'No element indexed by 1',
    });
  });

  // applySourceMap() looks positions up the same way.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 2 },
    source: 'mid.js',
  });
  generator.applySourceMap(
    new SourceMapConsumer({
      version: 3,
      file: 'mid.js',
      sources: ['a.js'],
      names: [],
      mappings: 'EAAA,ACAA',
    })
  );
  assert.deepStrictEqual(generator.toJSON().sources, ['a.js']);
});

test('originalPositionFor returns no name for a name index outside the names', () => {
  // The name indices are 1 and -1, with one name.
  ['AAAAC', 'AAAAD', 'AAAAA,AAAAC'].forEach(function (mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: ['n'],
      mappings: mappings,
    });
    assert.deepStrictEqual(
      consumer.originalPositionFor({ line: 1, column: 0 }),
      { source: 'a.js', line: 1, column: 0, name: null }
    );
  });
});

test('originalPositionFor finds a tied mapping with a source when a column is a string', () => {
  // The typings don't allow a string, but the generator takes it, and it has
  // to give the same answer with and without going through JSON.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 2 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });
  generator.addMapping({ generated: { line: 1, column: '2' } });
  [
    SourceMapConsumer.fromSourceMap(generator),
    new SourceMapConsumer(generator.toJSON()),
  ].forEach(function (consumer) {
    [
      SourceMapConsumer.GREATEST_LOWER_BOUND,
      SourceMapConsumer.LEAST_UPPER_BOUND,
    ].forEach(function (bias) {
      assert.deepStrictEqual(
        consumer.originalPositionFor({ line: 1, column: 2, bias: bias }),
        { source: 'a.js', line: 1, column: 0, name: null }
      );
    });
  });
});

test('lookups that walk along lines, back and forth, match lookups on fresh consumers', () => {
  var generator = new SourceMapGenerator({ file: 'out.js' });
  [
    [1, 0],
    [1, 4],
    [1, 8],
    [2, 0],
    [2, 6],
    [2, 6],
    [3, 2],
  ].forEach(function (generated, i) {
    generator.addMapping({
      generated: { line: generated[0], column: generated[1] },
      original: { line: i + 1, column: 0 },
      source: 'a.js',
    });
  });
  var map = generator.toJSON();
  var lub = SourceMapConsumer.LEAST_UPPER_BOUND;
  var needles = [
    { line: 1, column: 0 },
    { line: 1, column: 5 },
    { line: 1, column: 9 },
    { line: 1, column: 3 }, // back on the same line
    { line: 2, column: 0 },
    { line: 2, column: 6 }, // two mappings here: the last one wins
    { line: 2, column: 7 },
    { line: 3, column: 9 },
    { line: 1, column: 3 }, // back to an earlier line
    { line: 2, column: 1, bias: lub },
    { line: 2, column: 6 },
    { line: '2', column: '7' },
    { line: 2, column: 7, bias: lub },
    { line: 1, column: 8 },
    { line: 1, column: Infinity },
    { line: 2, column: 6.5 },
  ];
  [
    new SourceMapConsumer(map),
    SourceMapConsumer.fromSourceMap(
      SourceMapGenerator.fromSourceMap(new SourceMapConsumer(map))
    ),
  ].forEach(function (walked) {
    needles.forEach(function (needle) {
      assert.deepStrictEqual(
        walked.originalPositionFor(needle),
        new SourceMapConsumer(map).originalPositionFor(needle),
        JSON.stringify(needle)
      );
    });
  });
});

test('generatedPositionFor follows a sourceRoot reassigned after a lookup', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js', 'sub/a.js'],
    sourceRoot: 'http://x/',
    names: [],
    // a.js line 1 → generated column 0; sub/a.js line 1 → column 1.
    mappings: 'AAAA,CCAA',
  });
  var query = { source: 'http://x/sub/a.js', line: 1, column: 0 };
  assert.strictEqual(consumer.generatedPositionFor(query).column, 1);
  assert.strictEqual(consumer.generatedPositionFor(query).column, 1);
  consumer.sourceRoot = 'http://x/sub';
  // Now relative to the new root, the same URL is a.js.
  assert.strictEqual(consumer.generatedPositionFor(query).column, 0);
});

test('generatedPositionFor returns the first of several mappings at the same original position', () => {
  // a.js line 1 column 0 at generated columns 2, 4 and 6 of line 1, and at
  // column 1 of line 2.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'EAAA,EAAA,EAAA;CAAA',
  });
  var GLB = SourceMapConsumer.GREATEST_LOWER_BOUND;
  var LUB = SourceMapConsumer.LEAST_UPPER_BOUND;
  var first = consumer._originalMappings[0];
  [
    { source: 'a.js', line: 1, column: 0, bias: GLB },
    { source: 'a.js', line: 1, column: 0, bias: LUB },
    { source: 'a.js', line: 1, column: 5, bias: GLB },
  ].forEach(function (query) {
    var position = consumer.generatedPositionFor(query);
    assert.strictEqual(position.line, first.generatedLine);
    assert.strictEqual(position.column, first.generatedColumn);
  });
  assert.deepStrictEqual([first.generatedLine, first.generatedColumn], [2, 1]);
});

test('generatedPositionFor() answers the same with the per-line index', () => {
  // Each mapping on its own generated line. a.js: 1:0, 1:4 (twice), 3:2,
  // then 4:0 to 9:0. b.js: 2:0 and 5:1.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  var generatedLine = 1;
  function add(source, line, column) {
    generator.addMapping({
      generated: { line: generatedLine++, column: 0 },
      original: { line: line, column: column },
      source: source,
    });
  }
  add('a.js', 1, 0); // generated line 1
  add('a.js', 1, 4); // 2
  add('a.js', 3, 2); // 3
  for (var line = 4; line <= 9; line++) add('a.js', line, 0); // 4 to 9
  add('b.js', 2, 0); // 10
  add('b.js', 5, 1); // 11
  add('a.js', 1, 4); // 12: a second generated position for a.js 1:4
  var consumer = new SourceMapConsumer(generator.toJSON());
  // The index is built on the 16th reverse lookup.
  for (var warm = 0; warm < 16; warm++) {
    consumer.generatedPositionFor({ source: 'a.js', line: 1, column: 0 });
  }
  var lub = SourceMapConsumer.LEAST_UPPER_BOUND;
  var nothing = { line: null, column: null, lastColumn: null };
  function at(line) {
    return { line: line, column: 0, lastColumn: null };
  }
  [
    [{ source: 'a.js', line: 1, column: 4 }, at(2)],
    [{ source: 'a.js', line: 1, column: 9 }, at(2)],
    // A line without mappings: the mapping before it, or with LUB after it.
    [{ source: 'a.js', line: 2, column: 0 }, at(2)],
    [{ source: 'a.js', line: 2, column: 0, bias: lub }, at(3)],
    // Before the line's only mapping.
    [{ source: 'a.js', line: 3, column: 1 }, at(2)],
    [{ source: 'a.js', line: 3, column: 1, bias: lub }, at(3)],
    [{ source: 'a.js', line: 9, column: 5 }, at(9)],
    // Past the source's last line.
    [{ source: 'a.js', line: 10, column: 0 }, at(9)],
    [{ source: 'a.js', line: 10, column: 0, bias: lub }, nothing],
    // Before the source's first line: the mapping before is another source's.
    [{ source: 'b.js', line: 1, column: 0 }, nothing],
    [{ source: 'b.js', line: 1, column: 0, bias: lub }, at(10)],
    [{ source: 'b.js', line: 4, column: 7 }, at(10)],
    [{ source: 'b.js', line: 4, column: 7, bias: lub }, at(11)],
    [{ source: 'a.js', line: 2.5, column: 0 }, at(2)],
    [{ source: 'a.js', line: '3', column: 2 }, at(3)],
  ].forEach(function (pair) {
    assert.deepStrictEqual(
      consumer.generatedPositionFor(pair[0]),
      pair[1],
      JSON.stringify(pair[0])
    );
  });
  assert.ok(Array.isArray(consumer._originalLineStarts));

  // Before the 16th reverse lookup there is no index yet.
  var fresh = new SourceMapConsumer(generator.toJSON());
  fresh.generatedPositionFor({ source: 'a.js', line: 1, column: 0 });
  assert.strictEqual(fresh._originalLineStarts, null);
});

test('the per-line index for generatedPositionFor() is skipped for a far original line', () => {
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 5000, column: 0 },
    source: 'a.js',
  });
  var consumer = new SourceMapConsumer(generator.toJSON());
  for (var warm = 0; warm < 16; warm++) {
    consumer.generatedPositionFor({ source: 'a.js', line: 1, column: 0 });
  }
  assert.deepStrictEqual(
    consumer.generatedPositionFor({ source: 'a.js', line: 5000, column: 0 }),
    { line: 1, column: 0, lastColumn: null }
  );
  assert.deepStrictEqual(
    consumer.generatedPositionFor({ source: 'a.js', line: 7, column: 0 }),
    { line: null, column: null, lastColumn: null }
  );
  assert.strictEqual(consumer._originalLineStarts, false);

  // Most mappings on one original line: the index would narrow nothing.
  var oneLine = new SourceMapGenerator({ file: 'out.js' });
  for (var column = 0; column < 10; column++) {
    oneLine.addMapping({
      generated: { line: 1, column: column },
      original: { line: 1, column: column },
      source: 'a.js',
    });
  }
  oneLine.addMapping({
    generated: { line: 2, column: 0 },
    original: { line: 2, column: 0 },
    source: 'a.js',
  });
  var concentrated = new SourceMapConsumer(oneLine.toJSON());
  for (warm = 0; warm < 16; warm++) {
    concentrated.generatedPositionFor({ source: 'a.js', line: 1, column: 0 });
  }
  assert.deepStrictEqual(
    concentrated.generatedPositionFor({ source: 'a.js', line: 1, column: 7 }),
    { line: 1, column: 7, lastColumn: null }
  );
  assert.strictEqual(concentrated._originalLineStarts, false);
});

test('allGeneratedPositionsFor() answers the same with the per-line index', () => {
  // The map from the generatedPositionFor() index test: a.js 1:0, 1:4
  // (twice), 3:2, 4:0 to 9:0; b.js 2:0 and 5:1; one generated line each.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  var generatedLine = 1;
  function add(source, line, column) {
    generator.addMapping({
      generated: { line: generatedLine++, column: 0 },
      original: { line: line, column: column },
      source: source,
    });
  }
  add('a.js', 1, 0);
  add('a.js', 1, 4);
  add('a.js', 3, 2);
  for (var line = 4; line <= 9; line++) add('a.js', line, 0);
  add('b.js', 2, 0);
  add('b.js', 5, 1);
  add('a.js', 1, 4);
  var consumer = new SourceMapConsumer(generator.toJSON());
  // The index is built on the 16th reverse lookup.
  for (var warm = 0; warm < 16; warm++) {
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1 });
  }
  function lines(positions) {
    return positions.map(function (p) {
      return p.line;
    });
  }
  [
    [{ source: 'a.js', line: 1 }, [1, 2, 12]],
    [{ source: 'a.js', line: 1, column: 4 }, [2, 12]],
    // No mapping on line 2: without a column, the next line's mappings.
    [{ source: 'a.js', line: 2 }, [3]],
    [{ source: 'a.js', line: 2, column: 0 }, []],
    // With a column: the closest mapping at or after it on the same line.
    [{ source: 'a.js', line: 3, column: 1 }, [3]],
    [{ source: 'a.js', line: 9 }, [9]],
    // Past a.js's last line, the next mapping is b.js's.
    [{ source: 'a.js', line: 10 }, []],
    [{ source: 'b.js', line: 1 }, [10]],
    [{ source: 'b.js', line: 3, column: 9 }, []],
    [{ source: 'a.js', line: 2.5 }, [3]],
    [{ source: 'a.js', line: '3' }, [3]],
  ].forEach(function (pair) {
    assert.deepStrictEqual(
      lines(consumer.allGeneratedPositionsFor(pair[0])),
      pair[1],
      JSON.stringify(pair[0])
    );
  });
  assert.ok(Array.isArray(consumer._originalLineStarts));
  assert.throws(
    () => consumer.allGeneratedPositionsFor({ source: 'a.js', line: 0 }),
    {
      name: 'TypeError',
      message: 'Line must be greater than or equal to 1, got 0',
    }
  );
  assert.throws(
    () =>
      consumer.allGeneratedPositionsFor({
        source: 'a.js',
        line: 1,
        column: -1,
      }),
    {
      name: 'TypeError',
      message: 'Column must be greater than or equal to 0, got -1',
    }
  );
});
test('lookups on lines without mappings and past the last line return nulls', () => {
  var lub = SourceMapConsumer.LEAST_UPPER_BOUND;
  var nothing = { source: null, line: null, column: null, name: null };
  function at(line, column) {
    return { source: 'a.js', line: line, column: column, name: null };
  }
  function consumerFor(mappings) {
    var generator = new SourceMapGenerator({ file: 'out.js' });
    mappings.forEach(function (m) {
      generator.addMapping({
        generated: { line: m[0], column: m[1] },
        original: { line: m[2], column: m[3] },
        source: 'a.js',
      });
    });
    return new SourceMapConsumer(generator.toJSON());
  }
  function check(consumer, pairs) {
    pairs.forEach(function (pair) {
      assert.deepStrictEqual(
        consumer.originalPositionFor(pair[0]),
        pair[1],
        JSON.stringify(pair[0])
      );
    });
    // Spread over enough lines that the per-line index is used.
    assert.ok(consumer._lineStarts instanceof Int32Array);
  }

  // Line 1: columns 0 and 5. Lines 2 and 3: nothing. Line 4: column 2.
  // Lines 5 to 10: column 0.
  var mappings = [
    [1, 0, 1, 0],
    [1, 5, 1, 1],
    [4, 2, 2, 1],
  ];
  for (var line = 5; line <= 10; line++) mappings.push([line, 0, line - 2, 0]);
  check(consumerFor(mappings), [
    [{ line: 1, column: 0 }, at(1, 0)],
    [{ line: 1, column: 7 }, at(1, 1)],
    [{ line: 2, column: 0 }, nothing],
    [{ line: 2, column: 0, bias: lub }, nothing],
    [{ line: 3, column: 9 }, nothing],
    [{ line: 4, column: 0 }, nothing],
    [{ line: 4, column: 0, bias: lub }, at(2, 1)],
    [{ line: 4, column: 9 }, at(2, 1)],
    [{ line: 4, column: 9, bias: lub }, nothing],
    [{ line: 7, column: 4 }, at(5, 0)],
    [{ line: 11, column: 0 }, nothing],
    [{ line: 4.5, column: 3 }, nothing],
    // The search compares '4' as the number 4, but the found mapping's line
    // isn't === '4', so a string line finds nothing.
    [{ line: '4', column: 3 }, nothing],
  ]);

  // Empty lines before the first mapping, which is on line 3.
  var late = [];
  for (line = 3; line <= 10; line++) late.push([line, 0, line - 2, 0]);
  check(consumerFor(late), [
    [{ line: 1, column: 0 }, nothing],
    [{ line: 2, column: 0, bias: lub }, nothing],
    [{ line: 3, column: 4 }, at(1, 0)],
  ]);
});

test('the per-line index is skipped when the last line is far past the mappings or most mappings share a line', () => {
  var far = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: ';'.repeat(2000) + 'AAAA',
  });
  assert.deepStrictEqual(far.originalPositionFor({ line: 2001, column: 0 }), {
    source: 'a.js',
    line: 1,
    column: 0,
    name: null,
  });
  assert.deepStrictEqual(far.originalPositionFor({ line: 5, column: 0 }), {
    source: null,
    line: null,
    column: null,
    name: null,
  });
  assert.strictEqual(far._lineStarts, false);

  // One mapping on each of eight lines: the index narrows a search to one.
  var spread = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA;AACA;AACA;AACA;AACA;AACA;AACA;AACA',
  });
  assert.deepStrictEqual(spread.originalPositionFor({ line: 5, column: 3 }), {
    source: 'a.js',
    line: 5,
    column: 0,
    name: null,
  });
  assert.ok(spread._lineStarts instanceof Int32Array);

  // Every mapping on one line: the index would narrow nothing.
  var oneLine = new SourceMapConsumer(util.testMap);
  oneLine.originalPositionFor({ line: 1, column: 0 });
  assert.strictEqual(oneLine._lineStarts, false);
});

test('originalPositionFor looks up a section that starts in the middle of a line', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' },
      },
      {
        offset: { line: 0, column: 10 },
        map: {
          version: 3,
          sources: ['b.js'],
          names: [],
          mappings: encodeSegmentLines([
            [
              [0, 0, 0, 0],
              [4, 0, 0, 7],
            ],
            [
              [2, 0, 1, 0],
              [12, 0, 1, 5],
            ],
          ]),
        },
      },
    ],
  });
  [
    [1, 9, 'a.js', 1, 0],
    [1, 10, 'b.js', 1, 0],
    [1, 13, 'b.js', 1, 0],
    [1, 14, 'b.js', 1, 7],
    // The offset's column applies only to the section's first line.
    [2, 2, 'b.js', 2, 0],
    [2, 11, 'b.js', 2, 0],
    [2, 12, 'b.js', 2, 5],
  ].forEach(function (c) {
    assert.deepStrictEqual(
      consumer.originalPositionFor({ line: c[0], column: c[1] }),
      { source: c[2], line: c[3], column: c[4], name: null },
      c[0] + ':' + c[1]
    );
  });
});

// The spec doesn't allow sections to overlap. This isn't a promise about such
// maps, only a check that they still load and come out in generated order.
test('eachMapping sorts an invalid indexed map whose section runs into the next one', () => {
  var mappings = mappingsOf({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: encodeSegmentLines([
            [
              [0, 0, 0, 0],
              [20, 0, 0, 20],
            ],
          ]),
        },
      },
      {
        offset: { line: 0, column: 10 },
        map: { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
      },
    ],
  });
  assert.deepStrictEqual(mappings, [
    [1, 0, 'a.js', 1, 0, null],
    [1, 10, 'b.js', 1, 0, null],
    [1, 20, 'a.js', 1, 20, null],
  ]);
});

test('eachMapping in the original order skips segments without a source', () => {
  var map = {
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA,E,EACA',
  };
  [map, inOneSection(map)].forEach(function (m) {
    assert.deepStrictEqual(mappingsOf(m), [
      [1, 0, 'a.js', 1, 0, null],
      [1, 2, null, null, null, null],
      [1, 4, 'a.js', 2, 0, null],
    ]);
    assert.deepStrictEqual(mappingsOf(m, SourceMapConsumer.ORIGINAL_ORDER), [
      [1, 0, 'a.js', 1, 0, null],
      [1, 4, 'a.js', 2, 0, null],
    ]);
  });
});

test('mappings on one original line are ordered by their original column', () => {
  var map = {
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: encodeSegmentLines([
      [
        [0, 0, 0, 9],
        [5, 0, 0, 2],
        [8, 0, 0, 4],
      ],
    ]),
  };
  [map, inOneSection(map)].forEach(function (m) {
    var consumer = new SourceMapConsumer(m);
    assert.deepStrictEqual(mappingsOf(m, SourceMapConsumer.ORIGINAL_ORDER), [
      [1, 5, 'a.js', 1, 2, null],
      [1, 8, 'a.js', 1, 4, null],
      [1, 0, 'a.js', 1, 9, null],
    ]);
    [
      [2, 5],
      [4, 8],
      [9, 0],
    ].forEach(function (pair) {
      assert.deepStrictEqual(
        consumer.generatedPositionFor({
          source: 'a.js',
          line: 1,
          column: pair[0],
        }),
        { line: 1, column: pair[1], lastColumn: null }
      );
    });
  });
});

test('mappings at one generated position stay in order when the map lists them in order', () => {
  // Eight mappings at column 0, by original column and then by original line.
  // The mapping at column 5 comes first, so that the line has to be sorted.
  var byColumn = [];
  var byLine = [];
  for (var i = 0; i < 8; i++) {
    byColumn.push([0, 0, 0, i]);
    byLine.push([0, 0, i, 0]);
  }
  [byColumn, byLine, byColumn.slice(0, 2)].forEach(function (tied) {
    var expected = tied.map(function (s) {
      return [1, 0, 'a.js', s[2] + 1, s[3], null];
    });
    [tied, [[5, 0, 9, 9]].concat(tied)].forEach(function (segments) {
      var map = {
        version: 3,
        sources: ['a.js'],
        names: [],
        mappings: encodeSegmentLines([segments]),
      };
      [map, inOneSection(map)].forEach(function (m) {
        assert.deepStrictEqual(mappingsOf(m).slice(0, tied.length), expected);
      });
    });
  });
});

test('a mapping without a source stays after one with a source at the same position', () => {
  // Column 5 comes first, so that the line has to be sorted.
  var map = {
    version: 3,
    sources: ['a.js', 'b.js'],
    names: [],
    mappings: 'KCAA,LAAA,A',
  };
  [map, inOneSection(map)].forEach(function (m) {
    assert.deepStrictEqual(mappingsOf(m), [
      [1, 0, 'b.js', 1, 0, null],
      [1, 0, null, null, null, null],
      [1, 5, 'b.js', 1, 0, null],
    ]);
  });
});

test('reverse lookups find every source, with and without the per-line index', () => {
  // a.js to e.js have mappings on lines 3, 5 and 7, f.js only on line 1 and
  // g.js only on line 12.
  var names = ['a.js', 'b.js', 'c.js', 'd.js', 'e.js', 'f.js', 'g.js'];
  var lines = [];
  for (var s = 0; s < 5; s++) {
    [2, 4, 6].forEach(function (line) {
      lines.push([[0, s, line, 4]]);
    });
  }
  lines.push([[0, 5, 0, 4]], [[0, 6, 11, 4]]);
  var map = {
    version: 3,
    sources: names,
    names: [],
    mappings: encodeSegmentLines(lines),
  };
  var indexed = new SourceMapConsumer(map);
  // The index is built on the 16th reverse lookup.
  for (var warm = 0; warm < 16; warm++) {
    indexed.generatedPositionFor({ source: 'a.js', line: 3, column: 4 });
  }
  assert.ok(Array.isArray(indexed._originalLineStarts));

  // closest: the generated line of this source's last mapping at or before the
  // position. next: of its first mapping on this line or a later one.
  function check(source, line, closest, next) {
    // A new consumer for every lookup never gets to building the index.
    [indexed, null].forEach(function (shared) {
      var message =
        source + ':' + line + (shared ? ' with' : ' without') + ' the index';
      assert.deepStrictEqual(
        (shared || new SourceMapConsumer(map)).generatedPositionFor({
          source: source,
          line: line,
          column: 4,
        }),
        {
          line: closest,
          column: closest === null ? null : 0,
          lastColumn: null,
        },
        message
      );
      assert.deepStrictEqual(
        (shared || new SourceMapConsumer(map)).allGeneratedPositionsFor({
          source: source,
          line: line,
        }),
        next === null ? [] : [{ line: next, column: 0, lastColumn: null }],
        message
      );
    });
  }
  for (var i = 0; i < 5; i++) {
    var first = i * 3 + 1;
    check(names[i], 1, null, first);
    check(names[i], 3, first, first);
    check(names[i], 4, first, first + 1);
    check(names[i], 5, first + 1, first + 1);
    check(names[i], 7, first + 2, first + 2);
    check(names[i], 8, first + 2, null);
    check(names[i], 12, first + 2, null);
  }
  check('f.js', 1, 16, 16);
  check('f.js', 2, 16, null);
  check('g.js', 11, null, 17);
  check('g.js', 12, 17, 17);
});

test('allGeneratedPositionsFor returns every mapping at a column other than 0', () => {
  var segments = [];
  var expected = [];
  for (var i = 0; i < 7; i++) {
    segments.push([i, 0, 0, 4]);
    expected.push({ line: 1, column: i, lastColumn: null });
  }
  // Another column of the same original line isn't a part of the result.
  segments.push([7, 0, 0, 5]);
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: encodeSegmentLines([segments]),
  });
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1, column: 4 }),
    expected
  );
});

test('allGeneratedPositionsFor with a column returns lastColumn after computeColumnSpans', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA,KAAK',
  });
  consumer.computeColumnSpans();
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1, column: 0 }),
    [{ line: 1, column: 0, lastColumn: 4 }]
  );
  assert.deepStrictEqual(
    consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1, column: 5 }),
    [{ line: 1, column: 5, lastColumn: Infinity }]
  );
});

test('originalPositionFor finds every mapping on lines of any length', () => {
  // buildLineStarts() gallops to the end of a line in steps of a power of two,
  // so try lengths at, between and past those.
  for (var perLine = 1; perLine <= 9; perLine++) {
    var lines = [];
    for (var line = 0; line < 8; line++) {
      var segments = [];
      for (var i = 0; i < perLine; i++) {
        segments.push([i * 2, 0, line, i]);
      }
      lines.push(segments);
    }
    var consumer = new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: encodeSegmentLines(lines),
    });
    lines.forEach(function (segments, line) {
      segments.forEach(function (s) {
        assert.deepStrictEqual(
          consumer.originalPositionFor({ line: line + 1, column: s[0] + 1 }),
          { source: 'a.js', line: line + 1, column: s[3], name: null },
          perLine + ' per line, ' + (line + 1) + ':' + (s[0] + 1)
        );
      });
    });
    assert.ok(consumer._lineStarts instanceof Int32Array);
  }
});

test('originalPositionFor finds the first mapping from a column after it', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA,KAAK',
  });
  assert.deepStrictEqual(consumer.originalPositionFor({ line: 1, column: 3 }), {
    source: 'a.js',
    line: 1,
    column: 0,
    name: null,
  });
});

test('lookups in a map without mappings return nulls', () => {
  var map = { version: 3, sources: ['a.js'], names: [], mappings: '' };
  [map, inOneSection(map)].forEach(function (m) {
    var consumer = new SourceMapConsumer(m);
    [
      SourceMapConsumer.GREATEST_LOWER_BOUND,
      SourceMapConsumer.LEAST_UPPER_BOUND,
    ].forEach(function (bias) {
      assert.deepStrictEqual(
        consumer.originalPositionFor({ line: 1, column: 0, bias: bias }),
        { source: null, line: null, column: null, name: null }
      );
      assert.deepStrictEqual(
        consumer.generatedPositionFor({
          source: 'a.js',
          line: 1,
          column: 0,
          bias: bias,
        }),
        { line: null, column: null, lastColumn: null }
      );
    });
    assert.deepStrictEqual(
      consumer.allGeneratedPositionsFor({ source: 'a.js', line: 1 }),
      []
    );
  });
});

test('sourceContentFor reports a missing source for every kind of sourceRoot', () => {
  [
    undefined,
    '',
    'src',
    '/src',
    'http://example.com',
    'http://example.com/',
    'http://example.com/src',
    'file:///',
    'file:///src',
  ].forEach(function (sourceRoot) {
    var map = {
      version: 3,
      sources: ['a.js'],
      sourcesContent: ['a'],
      names: [],
      mappings: 'AAAA',
    };
    if (sourceRoot !== undefined) map.sourceRoot = sourceRoot;
    var consumer = new SourceMapConsumer(map);
    var message = 'sourceRoot: ' + sourceRoot;
    assert.strictEqual(consumer.sourceContentFor('b.js', true), null, message);
    assert.throws(
      () => consumer.sourceContentFor('b.js'),
      { name: 'Error', message: '"b.js" is not in the SourceMap.' },
      message
    );
  });

  // The error names the source relative to the sourceRoot.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    sourcesContent: ['a'],
    sourceRoot: 'http://example.com/src',
    names: [],
    mappings: 'AAAA',
  });
  assert.throws(
    () => consumer.sourceContentFor('http://example.com/src/b.js'),
    { message: '"b.js" is not in the SourceMap.' }
  );
});

test('sourceContentFor tries "/" + source only when the sourceRoot has no path', () => {
  function contentFor(sourceRoot) {
    return new SourceMapConsumer({
      version: 3,
      sources: ['/a.js'],
      sourcesContent: ['a'],
      sourceRoot: sourceRoot,
      names: [],
      mappings: 'AAAA',
    }).sourceContentFor('a.js', true);
  }
  assert.strictEqual(contentFor('http://example.com'), 'a');
  assert.strictEqual(contentFor('http://example.com/'), 'a');
  assert.strictEqual(contentFor('http://example.com/src'), null);
});

test('a sourceRoot reassigned after construction resolves against the source map URL', () => {
  var map = { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' };
  var url = 'http://example.com/maps/out.js.map';
  [
    new SourceMapConsumer(map, url),
    SourceMapConsumer.fromSourceMap(
      SourceMapGenerator.fromSourceMap(new SourceMapConsumer(map)),
      url
    ),
  ].forEach(function (consumer) {
    assert.strictEqual(
      consumer.originalPositionFor({ line: 1, column: 0 }).source,
      'http://example.com/maps/a.js'
    );
    consumer.sourceRoot = 'src';
    assert.strictEqual(
      consumer.originalPositionFor({ line: 1, column: 0 }).source,
      'http://example.com/maps/src/a.js'
    );
    var seen = [];
    consumer.eachMapping(function (m) {
      seen.push(m.source);
    });
    assert.deepStrictEqual(seen, ['http://example.com/maps/src/a.js']);
  });
});

test('a source map URL that is not absolute throws', () => {
  assert.throws(
    () =>
      new SourceMapConsumer(
        { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' },
        'maps/out.js.map'
      ).sources,
    { name: 'Error', message: 'sourceMapURL could not be parsed' }
  );
});

// https://github.com/7rulnik/source-map-js/issues/174
test('thousands of identical mappings do not overflow the stack', () => {
  var count = 12000;
  var map = {
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: new Array(count).fill('AAAA').join(','),
  };
  // fromSourceMap() reads the generator's own list, which keeps repeats.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  for (var i = 0; i < count; i++) {
    generator.addMapping({
      generated: { line: 1, column: 0 },
      original: { line: 1, column: 0 },
      source: 'a.js',
    });
  }
  var position = { line: 1, column: 0, lastColumn: null };
  [
    () => new SourceMapConsumer(map),
    () => new SourceMapConsumer(inOneSection(map)),
    () => SourceMapConsumer.fromSourceMap(generator),
  ].forEach(function (create) {
    // Each on a new consumer, because the first of these calls sorts.
    assert.deepStrictEqual(
      create().generatedPositionFor({ source: 'a.js', line: 1, column: 0 }),
      position
    );
    var all = create().allGeneratedPositionsFor({ source: 'a.js', line: 1 });
    assert.strictEqual(all.length, count);
    assert.deepStrictEqual(all[count - 1], position);
    var seen = 0;
    create().eachMapping(
      function () {
        seen++;
      },
      null,
      SourceMapConsumer.ORIGINAL_ORDER
    );
    assert.strictEqual(seen, count);
  });
});

test('indexed lookups carry an earlier mapping across an empty prefix on the same line', () => {
  function section(column, mappings) {
    return {
      offset: { line: 0, column },
      map: { version: 3, sources: ['a.js'], names: [], mappings },
    };
  }

  // The first section maps column 3. The last starts at 5 but maps only
  // column 8. Compare the same positions in an equivalent flat map.
  const flat = new SourceMapConsumer(section(0, 'GAGA,KAHA').map);
  const indexed = new SourceMapConsumer({
    version: 3,
    sections: [section(0, 'GAGA'), section(4, ''), section(5, 'GAAA')],
  });
  for (const column of [2, 3, 4, 5, 6, 8, 7]) {
    const needle = { line: 1, column };
    assert.deepEqual(
      indexed.originalPositionFor(needle),
      flat.originalPositionFor(needle)
    );
  }
  const next = {
    line: 1,
    column: 6,
    bias: SourceMapConsumer.LEAST_UPPER_BOUND,
  };
  assert.deepEqual(
    indexed.originalPositionFor(next),
    flat.originalPositionFor(next)
  );
  assert.equal(
    indexed.originalPositionFor({ line: 2, column: 6 }).source,
    null
  );

  // An explicit unmapped segment at column 4 stops the search.
  const unmapped = new SourceMapConsumer({
    version: 3,
    sections: [section(0, 'GAGA'), section(4, 'A'), section(5, 'GAAA')],
  });
  assert.equal(
    unmapped.originalPositionFor({ line: 1, column: 6 }).source,
    null
  );
});

test('an empty nested section keeps the search on the requested line and in the requested direction', () => {
  const map = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: 'AAAA;CACA',
        },
      },
      {
        offset: { line: 1, column: 3 },
        map: {
          version: 3,
          sections: [
            {
              offset: { line: 0, column: 0 },
              map: { version: 3, sources: [], names: [], mappings: '' },
            },
          ],
        },
      },
    ],
  });
  assert.equal(map.originalPositionFor({ line: 2, column: 4 }).line, 2);
  assert.equal(
    map.originalPositionFor({
      line: 2,
      column: 4,
      bias: SourceMapConsumer.LEAST_UPPER_BOUND,
    }).line,
    null
  );
  assert.equal(map.originalPositionFor({ line: 3, column: 4 }).line, null);
});

test('indexed lookups give the same result as a flat map with the same mappings', () => {
  // The mappings of a section that is one column wide: its column, and the
  // original line or null. A mapping at column 1 is where the next section
  // starts.
  var choices = [
    [],
    [[0, 1]],
    [[0, null]],
    [
      [0, 1],
      [0, null],
    ],
    [
      [0, null],
      [0, 1],
    ],
    [[1, 1]],
    [[1, null]],
    [
      [0, null],
      [1, 1],
    ],
    [
      [0, 1],
      [1, null],
    ],
    [
      [1, 1],
      [1, null],
    ],
  ];
  function encode(segments) {
    var previous = [0, 0, 0];
    return segments
      .map(function (segment) {
        var fields = [segment.column - previous[0]];
        previous[0] = segment.column;
        if (segment.line !== null) {
          fields.push(segment.source - previous[1], segment.line - previous[2]);
          fields.push(0);
          previous[1] = segment.source;
          previous[2] = segment.line;
        }
        return fields.map(encodeVLQ).join('');
      })
      .join(',');
  }
  function lookups(map) {
    var consumer = new SourceMapConsumer(map);
    return [
      SourceMapConsumer.GREATEST_LOWER_BOUND,
      SourceMapConsumer.LEAST_UPPER_BOUND,
    ].map(function (bias) {
      return [0, 1, 2, 3, 4].map(function (column) {
        return consumer.originalPositionFor({
          line: 1,
          column: column,
          bias: bias,
        });
      });
    });
  }
  function check(picked, widths) {
    var flat = [];
    var sections = [];
    var offset = 0;
    picked.forEach(function (mappings, source) {
      var segments = mappings.map(function (mapping) {
        return { column: mapping[0], source: 0, line: mapping[1] };
      });
      mappings.forEach(function (mapping) {
        flat.push({
          column: offset + mapping[0],
          source: source,
          line: mapping[1],
        });
      });
      sections.push(section(0, offset, [source + '.js'], encode(segments)));
      offset += widths[source];
    });
    var indexed = { version: 3, sections: sections };
    var expected = lookups({
      version: 3,
      sources: ['0.js', '1.js', '2.js'],
      names: [],
      mappings: encode(flat),
    });
    var start = sections[1].offset.column;
    // The last two sections, in a section of their own.
    var nested = {
      version: 3,
      sections: [
        sections[0],
        {
          offset: sections[1].offset,
          map: {
            version: 3,
            sections: sections.slice(1).map(function (inner) {
              return {
                offset: { line: 0, column: inner.offset.column - start },
                map: inner.map,
              };
            }),
          },
        },
      ],
    };
    [indexed, inOneSection(indexed), nested].forEach(function (map) {
      assert.deepStrictEqual(lookups(map), expected, JSON.stringify(map));
    });
  }

  choices.forEach(function (first) {
    choices.forEach(function (second) {
      choices.forEach(function (third) {
        [
          [1, 1, 1],
          [0, 1, 1],
          [1, 0, 1],
          [2, 1, 1],
        ].forEach(function (widths) {
          // A mapping can't be past the start of the next section.
          var fits = [first, second].every(function (mappings, i) {
            return mappings.every(function (mapping) {
              return mapping[0] <= widths[i];
            });
          });
          if (fits) check([first, second, third], widths);
        });
      });
    });
  });
});

test('indexed lookups go back to an earlier section when the next one maps only later lines', () => {
  // On the second line of the last section: a mapping, and one without a
  // source.
  [';AAAA', ';A'].forEach(function (mappings) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sections: [
        section(0, 0, ['a.js'], 'AAAA'),
        section(0, 1, ['b.js'], mappings),
      ],
    });
    [1, 2].forEach(function (column) {
      assert.equal(
        consumer.originalPositionFor({ line: 1, column: column }).source,
        'a.js',
        mappings + ' at column ' + column
      );
    });
    assert.equal(
      consumer.originalPositionFor({ line: 2, column: 1 }).source,
      mappings === ';A' ? null : 'b.js'
    );
  });
});

test('indexed lookups ignore a source index out of range when an earlier section has a source there', () => {
  // The second section has no source with index 1. A flat map gives the same.
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'CAAA'),
      section(0, 1, ['b.js'], 'ACAA'),
    ],
  });
  assert.equal(
    consumer.originalPositionFor({ line: 1, column: 1 }).source,
    'a.js'
  );
});

test('indexed lookups do not read a broken section that starts after the position', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAAA'),
      {
        offset: { line: 0, column: 1 },
        map: {
          version: 3,
          sections: [section(0, 0, ['b.js'], ''), section(0, 1, ['c.js'], '!')],
        },
      },
    ],
  });
  assert.equal(
    consumer.originalPositionFor({ line: 1, column: 1 }).source,
    'a.js'
  );
  assert.throws(function () {
    consumer.originalPositionFor({ line: 1, column: 2 });
  }, /Invalid base64 digit/);
});

test('indexed lookups accept a line and a column given as strings', () => {
  // For example, taken from a stack trace with a regular expression.
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAAA,EAAE;AACA'),
      section(2, 5, ['b.js'], 'AAAA,EAAE'),
    ],
  });
  [
    [1, 2, 'a.js'],
    [2, 9, 'a.js'],
    [3, 7, 'b.js'],
  ].forEach(function (position) {
    [
      SourceMapConsumer.GREATEST_LOWER_BOUND,
      SourceMapConsumer.LEAST_UPPER_BOUND,
    ].forEach(function (bias) {
      var expected = consumer.originalPositionFor({
        line: position[0],
        column: position[1],
        bias: bias,
      });
      if (bias === SourceMapConsumer.GREATEST_LOWER_BOUND) {
        assert.equal(expected.source, position[2]);
      }
      assert.deepStrictEqual(
        consumer.originalPositionFor({
          line: String(position[0]),
          column: String(position[1]),
          bias: bias,
        }),
        expected
      );
    });
  });
});

test('a broken section does not break indexed lookups in the next one', () => {
  // The lookup is before the first mapping of b.js, so it also checks whether
  // a.js has a mapping there.
  [
    // Not a VLQ.
    section(0, 0, ['a.js'], '!'),
    // There is no source 1.
    section(0, 0, ['a.js'], 'ACAA'),
  ].forEach(function (broken) {
    [
      broken,
      {
        offset: { line: 0, column: 0 },
        map: { version: 3, sections: [broken] },
      },
    ].forEach(function (first) {
      var consumer = new SourceMapConsumer({
        version: 3,
        sections: [first, section(0, 5, ['b.js'], 'EAAA')],
      });
      assert.equal(
        consumer.originalPositionFor({ line: 1, column: 5 }).source,
        null
      );
      assert.equal(
        consumer.originalPositionFor({ line: 1, column: 7 }).source,
        'b.js'
      );
      // A lookup in the broken section still throws.
      assert.throws(function () {
        consumer.originalPositionFor({ line: 1, column: 4 });
      });
    });
  });
});

test('indexed lookups do not look for an answer past a broken section', () => {
  // The code around b.js's section can belong to it, so the answer from the
  // other side of it could be wrong. That's the same when two of the sections
  // are in an index map of their own.
  var a = section(0, 0, ['a.js'], 'AAAA');
  var b = section(0, 2, ['b.js'], '!');
  var c = section(0, 5, ['c.js'], 'EAAA');
  [
    [a, b, c],
    [
      { offset: { line: 0, column: 0 }, map: { version: 3, sections: [a, b] } },
      c,
    ],
  ].forEach(function (sections) {
    var consumer = new SourceMapConsumer({ version: 3, sections: sections });
    assert.equal(
      consumer.originalPositionFor({ line: 1, column: 5 }).source,
      null
    );
    assert.equal(
      consumer.originalPositionFor({
        line: 1,
        column: 1,
        bias: SourceMapConsumer.LEAST_UPPER_BOUND,
      }).source,
      null
    );
  });
});

test('indexed LEAST_UPPER_BOUND lookups stay on the line', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'AAAA;EAAA'),
      section(1, 4, ['b.js'], ''),
      section(1, 6, ['c.js'], 'CAAA;AAAA'),
      section(3, 0, ['d.js'], 'AAAA'),
    ],
  });
  [
    [1, 0, 'a.js'],
    // The next mapping is on line 2.
    [1, 1, null],
    [2, 0, 'a.js'],
    // Over the empty section, to the next one.
    [2, 3, 'c.js'],
    [2, 5, 'c.js'],
    [2, 8, null],
    [3, 0, 'c.js'],
    [3, 1, null],
    [4, 0, 'd.js'],
    [5, 0, null],
  ].forEach(function (lookup) {
    assert.equal(
      consumer.originalPositionFor({
        line: lookup[0],
        column: lookup[1],
        bias: SourceMapConsumer.LEAST_UPPER_BOUND,
      }).source,
      lookup[2],
      lookup.join(':')
    );
  });
});

test('indexed LEAST_UPPER_BOUND lookups find the first section on the line', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [section(0, 5, ['a.js'], 'AAAA')],
  });
  function source(line, column) {
    return consumer.originalPositionFor({
      line: line,
      column: column,
      bias: SourceMapConsumer.LEAST_UPPER_BOUND,
    }).source;
  }
  assert.equal(source(1, 0), 'a.js');
  assert.equal(source(1, 6), null);
  assert.equal(source(0, 0), null);
  assert.equal(source(1, -1), null);
});

test('indexed LEAST_UPPER_BOUND lookups accept a column given as a string', () => {
  // a.js has a mapping exactly where the section of b.js starts.
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      section(0, 0, ['a.js'], 'KAAA'),
      section(0, 5, ['b.js'], 'EAAA'),
    ],
  });
  [5, '5'].forEach(function (column) {
    assert.equal(
      consumer.originalPositionFor({
        line: 1,
        column: column,
        bias: SourceMapConsumer.LEAST_UPPER_BOUND,
      }).source,
      'a.js'
    );
  });
});

test('a broken section does not break indexed LEAST_UPPER_BOUND lookups in another one', () => {
  function lookup(first, second, column) {
    return new SourceMapConsumer({
      version: 3,
      sections: [
        section(0, 0, ['a.js'], first),
        section(0, 5, ['b.js'], second),
      ],
    }).originalPositionFor({
      line: 1,
      column: column,
      bias: SourceMapConsumer.LEAST_UPPER_BOUND,
    }).source;
  }
  // '!' is not a VLQ, and 'ACAA' has a source index outside the sources.
  ['!', 'ACAA', 'CCAA'].forEach(function (broken) {
    // a.js has a mapping where the broken section starts.
    assert.equal(lookup('KAAA', broken, 4), 'a.js');
    // a.js has nothing at or after the column.
    assert.equal(lookup('AAAA', broken, 4), null);
    // The broken section ends where b.js starts.
    assert.equal(lookup(broken, 'AAAA', 5), 'b.js');
    assert.equal(lookup(broken, 'EAAA', 5), 'b.js');
    // The broken section has the position.
    assert.throws(function () {
      lookup('AAAA', broken, 5);
    });
  });
});
