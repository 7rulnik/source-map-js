/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;
var SourceMapConsumer = require('../lib/source-map-consumer').SourceMapConsumer;
var BasicSourceMapConsumer =
  require('../lib/source-map-consumer').BasicSourceMapConsumer;
var SourceNode = require('../lib/source-node').SourceNode;
var util = require('./util');

test('some simple stuff', () => {
  var map = new SourceMapGenerator({
    file: 'foo.js',
    sourceRoot: '.',
  }).toJSON();
  assert.ok('file' in map);
  assert.ok('sourceRoot' in map);

  var map = new SourceMapGenerator().toJSON();
  assert.ok(!('file' in map));
  assert.ok(!('sourceRoot' in map));
});

test('JSON serialization', () => {
  var map = new SourceMapGenerator({
    file: 'foo.js',
    sourceRoot: '.',
  });
  assert.equal(map.toString(), JSON.stringify(map));
});

test('adding mappings (case 1)', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
  });

  assert.doesNotThrow(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
    });
  });
});

test('adding mappings (case 2)', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
  });

  assert.doesNotThrow(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
      source: 'bar.js',
      original: { line: 1, column: 1 },
    });
  });
});

test('adding mappings (case 3)', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
  });

  assert.doesNotThrow(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
      source: 'bar.js',
      original: { line: 1, column: 1 },
      name: 'someToken',
    });
  });
});

test('adding mappings (invalid)', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
  });

  // Not enough info.
  assert.throws(function () {
    map.addMapping({});
  });

  // original present but generated missing source -> invalid mapping branch.
  assert.throws(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
      original: { line: 1, column: 1 },
    });
  }, /Invalid mapping/);

  // original.line / original.column not numbers -> dedicated error message.
  assert.throws(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
      original: { line: null, column: null },
      source: 'a.js',
    });
  }, /original\.line and original\.column are not numbers/);
});

test('adding mappings with skipValidation', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
    skipValidation: true,
  });

  // Not enough info, caught by `util.getArgs`
  assert.throws(function () {
    map.addMapping({});
  });

  // Original file position, but no source. Not checked.
  assert.doesNotThrow(function () {
    map.addMapping({
      generated: { line: 1, column: 1 },
      original: { line: 1, column: 1 },
    });
  });
});

test('that the correct mappings are being generated', () => {
  var map = new SourceMapGenerator({
    file: 'min.js',
    sourceRoot: '/the/root',
  });

  map.addMapping({
    generated: { line: 1, column: 1 },
    original: { line: 1, column: 1 },
    source: 'one.js',
  });
  map.addMapping({
    generated: { line: 1, column: 5 },
    original: { line: 1, column: 5 },
    source: 'one.js',
  });
  map.addMapping({
    generated: { line: 1, column: 9 },
    original: { line: 1, column: 11 },
    source: 'one.js',
  });
  map.addMapping({
    generated: { line: 1, column: 18 },
    original: { line: 1, column: 21 },
    source: 'one.js',
    name: 'bar',
  });
  map.addMapping({
    generated: { line: 1, column: 21 },
    original: { line: 2, column: 3 },
    source: 'one.js',
  });
  map.addMapping({
    generated: { line: 1, column: 28 },
    original: { line: 2, column: 10 },
    source: 'one.js',
    name: 'baz',
  });
  map.addMapping({
    generated: { line: 1, column: 32 },
    original: { line: 2, column: 14 },
    source: 'one.js',
    name: 'bar',
  });

  map.addMapping({
    generated: { line: 2, column: 1 },
    original: { line: 1, column: 1 },
    source: 'two.js',
  });
  map.addMapping({
    generated: { line: 2, column: 5 },
    original: { line: 1, column: 5 },
    source: 'two.js',
  });
  map.addMapping({
    generated: { line: 2, column: 9 },
    original: { line: 1, column: 11 },
    source: 'two.js',
  });
  map.addMapping({
    generated: { line: 2, column: 18 },
    original: { line: 1, column: 21 },
    source: 'two.js',
    name: 'n',
  });
  map.addMapping({
    generated: { line: 2, column: 21 },
    original: { line: 2, column: 3 },
    source: 'two.js',
  });
  map.addMapping({
    generated: { line: 2, column: 28 },
    original: { line: 2, column: 10 },
    source: 'two.js',
    name: 'n',
  });

  map = JSON.parse(map.toString());

  util.assertEqualMaps(assert, map, util.testMap);
});

test('that adding a mapping with an empty string name does not break generation', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
  });

  map.addMapping({
    generated: { line: 1, column: 1 },
    source: 'bar.js',
    original: { line: 1, column: 1 },
    name: '',
  });

  assert.doesNotThrow(function () {
    JSON.parse(map.toString());
  });
});

test('that source content can be set', () => {
  var map = new SourceMapGenerator({
    file: 'min.js',
    sourceRoot: '/the/root',
  });
  map.addMapping({
    generated: { line: 1, column: 1 },
    original: { line: 1, column: 1 },
    source: 'one.js',
  });
  map.addMapping({
    generated: { line: 2, column: 1 },
    original: { line: 1, column: 1 },
    source: 'two.js',
  });
  map.setSourceContent('one.js', 'one file content');

  map = JSON.parse(map.toString());
  assert.equal(map.sources[0], 'one.js');
  assert.equal(map.sources[1], 'two.js');
  assert.equal(map.sourcesContent[0], 'one file content');
  assert.equal(map.sourcesContent[1], null);
});

test('.fromSourceMap', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMap)
  );
  util.assertEqualMaps(assert, map.toJSON(), util.testMap);
});

test('.fromSourceMap with sourcesContent', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMapWithSourcesContent)
  );
  util.assertEqualMaps(assert, map.toJSON(), util.testMapWithSourcesContent);
});

test('.fromSourceMap with single source', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMapSingleSource)
  );
  util.assertEqualMaps(assert, map.toJSON(), util.testMapSingleSource);
});

test('.fromSourceMap with empty mappings', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMapEmptyMappings)
  );
  util.assertEqualMaps(assert, map.toJSON(), util.testMapEmptyMappings);
});

test('.fromSourceMap with empty mappings and relative sources', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMapEmptyMappingsRelativeSources)
  );
  util.assertEqualMaps(
    assert,
    map.toJSON(),
    util.testMapEmptyMappingsRelativeSources_generatedExpected
  );
});

test('.fromSourceMap with multiple sources where mappings refers only to single source', () => {
  var map = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMapMultiSourcesMappingRefersSingleSourceOnly)
  );
  util.assertEqualMaps(
    assert,
    map.toJSON(),
    util.testMapMultiSourcesMappingRefersSingleSourceOnly
  );
});

// .fromSourceMap() used to throw "Cannot read properties of undefined
// (reading 'replace')" for an indexed map's consumer: it checked
// `sourceRoot !== null`, but IndexedSourceMapConsumer has no sourceRoot, so
// util.relative() got undefined. With that fixed, a source without content
// still threw '"b.js" is not in the SourceMap.': unlike
// BasicSourceMapConsumer's, IndexedSourceMapConsumer#sourceContentFor()
// throws for it unless asked to return null.
function indexedMapForGenerator(sectionB) {
  return {
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          sourcesContent: ['A'],
          names: ['x'],
          mappings: 'AAAAA',
        },
      },
      {
        offset: { line: 1, column: 2 },
        map: Object.assign(
          { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
          sectionB
        ),
      },
    ],
  };
}

function mappingsOf(consumer) {
  var mappings = [];
  consumer.eachMapping(function (m) {
    mappings.push([
      m.generatedLine,
      m.generatedColumn,
      m.source,
      m.originalLine,
      m.originalColumn,
      m.name,
    ]);
  });
  return mappings;
}

test('.fromSourceMap with an indexed map', () => {
  var consumer = new SourceMapConsumer(
    indexedMapForGenerator({ sourcesContent: ['B'] })
  );
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.sourcesContent, ['A', 'B']);
  assert.deepStrictEqual(
    mappingsOf(new SourceMapConsumer(json)),
    mappingsOf(consumer)
  );
});

test('.fromSourceMap with an indexed map and a source without content', () => {
  var consumer = new SourceMapConsumer(indexedMapForGenerator({}));
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.sourcesContent, ['A', null]);
  assert.deepStrictEqual(
    mappingsOf(new SourceMapConsumer(json)),
    mappingsOf(consumer)
  );
});

test('.fromSourceMap copies an indexed map with unmapped code, names and a file', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    file: 'out.js',
    sections: [
      {
        offset: { line: 0, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          sourcesContent: ['A'],
          names: ['first', 'second'],
          mappings: 'A,CAAAA,CAAAC',
        },
      },
      {
        offset: { line: 1, column: 0 },
        map: { version: 3, sources: ['b.js'], names: [], mappings: 'A,CAAA' },
      },
    ],
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.strictEqual(json.file, 'out.js');
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.names, ['first', 'second']);
  assert.deepStrictEqual(json.sourcesContent, ['A', null]);
  var expected = [
    [1, 0, null, null, null, null],
    [1, 1, 'a.js', 1, 0, 'first'],
    [1, 2, 'a.js', 1, 0, 'second'],
    [2, 0, null, null, null, null],
    [2, 1, 'b.js', 1, 0, null],
  ];
  assert.deepStrictEqual(mappingsOf(consumer), expected);
  assert.deepStrictEqual(mappingsOf(new SourceMapConsumer(json)), expected);
});

test('.fromSourceMap with a nested indexed map', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      { offset: { line: 0, column: 0 }, map: indexedMapForGenerator({}) },
    ],
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.sourcesContent, ['A', null]);
  assert.deepStrictEqual(
    mappingsOf(new SourceMapConsumer(json)),
    mappingsOf(consumer)
  );
});

test('.fromSourceMap keeps each source its content with a relative sourceRoot', () => {
  // The generator stores sources relative to the sourceRoot, then used to
  // apply the sourceRoot again when it wrote sourcesContent. src/vendor.js
  // turned into vendor.js, so both sources got vendor.js's content:
  // ['TWO', 'TWO'].
  var consumer = new SourceMapConsumer({
    version: 3,
    sourceRoot: 'src',
    sources: ['src/vendor.js', 'vendor.js'],
    sourcesContent: ['ONE', 'TWO'],
    names: [],
    mappings: 'AAAA,CCAA',
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepEqual(json.sources, ['src/vendor.js', 'vendor.js']);
  assert.deepEqual(json.sourcesContent, ['ONE', 'TWO']);
});

test('.toJSON() finds the content of a source that includes the sourceRoot', () => {
  var map = new SourceMapGenerator({ sourceRoot: 'src' });
  map.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'src/a.js',
  });
  map.setSourceContent('src/a.js', 'A');
  var json = map.toJSON();
  assert.deepEqual(json.sources, ['src/a.js']);
  assert.deepEqual(json.sourcesContent, ['A']);
});

test('.fromSourceMap keeps the content of a source that includes the sourceRoot', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sourceRoot: 'src',
    sources: ['src/a.js'],
    sourcesContent: ['A'],
    names: [],
    mappings: 'AAAA',
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepEqual(json.sources, ['src/a.js']);
  assert.deepEqual(json.sourcesContent, ['A']);
});

test('.fromSourceMap keeps a source without content without content', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sourceRoot: 'src',
    sources: ['src/a.js', 'a.js'],
    sourcesContent: [null, 'B'],
    names: [],
    mappings: 'AAAA,CCAA',
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepStrictEqual(json.sourcesContent, [null, 'B']);
});

test('setSourceContent() after .fromSourceMap still sets the content', () => {
  var generator = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer({
      version: 3,
      sourceRoot: 'src',
      sources: ['a.js'],
      sourcesContent: ['A'],
      names: [],
      mappings: 'AAAA',
    })
  );
  generator.setSourceContent('a.js', 'B');
  assert.deepEqual(generator.toJSON().sourcesContent, ['B']);
});

test('applySourceMap with sources that include the sourceRoot twice', () => {
  // applySourceMap() makes each source relative to the sourceRoot before it
  // calls setSourceContent(), which does it again, and toJSON() looks the
  // content up the same way. Looking up the exact source first would give
  // ['B', 'B'].
  var generator = new SourceMapGenerator({ sourceRoot: 'src', file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'bundle.js',
  });
  generator.addMapping({
    generated: { line: 1, column: 1 },
    original: { line: 1, column: 1 },
    source: 'bundle.js',
  });
  generator.applySourceMap(
    new SourceMapConsumer({
      version: 3,
      file: 'bundle.js',
      sources: ['src/src/a.js', 'src/src/src/a.js'],
      sourcesContent: ['A', 'B'],
      names: [],
      mappings: 'AAAA,CCAA',
    })
  );
  var json = generator.toJSON();
  assert.deepEqual(json.sources, ['src/a.js', 'src/src/a.js']);
  assert.deepEqual(json.sourcesContent, ['A', 'B']);
});

test('applySourceMap', () => {
  var node = new SourceNode(null, null, null, [
    new SourceNode(2, 0, 'fileX', 'lineX2\n'),
    'genA1\n',
    new SourceNode(2, 0, 'fileY', 'lineY2\n'),
    'genA2\n',
    new SourceNode(1, 0, 'fileX', 'lineX1\n'),
    'genA3\n',
    new SourceNode(1, 0, 'fileY', 'lineY1\n'),
  ]);
  var mapStep1 = node.toStringWithSourceMap({
    file: 'fileA',
  }).map;
  mapStep1.setSourceContent('fileX', 'lineX1\nlineX2\n');
  mapStep1 = mapStep1.toJSON();

  node = new SourceNode(null, null, null, [
    'gen1\n',
    new SourceNode(1, 0, 'fileA', 'lineA1\n'),
    new SourceNode(2, 0, 'fileA', 'lineA2\n'),
    new SourceNode(3, 0, 'fileA', 'lineA3\n'),
    new SourceNode(4, 0, 'fileA', 'lineA4\n'),
    new SourceNode(1, 0, 'fileB', 'lineB1\n'),
    new SourceNode(2, 0, 'fileB', 'lineB2\n'),
    'gen2\n',
  ]);
  var mapStep2 = node.toStringWithSourceMap({
    file: 'fileGen',
  }).map;
  mapStep2.setSourceContent('fileB', 'lineB1\nlineB2\n');
  mapStep2 = mapStep2.toJSON();

  node = new SourceNode(null, null, null, [
    'gen1\n',
    new SourceNode(2, 0, 'fileX', 'lineA1\n'),
    new SourceNode(2, 0, 'fileA', 'lineA2\n'),
    new SourceNode(2, 0, 'fileY', 'lineA3\n'),
    new SourceNode(4, 0, 'fileA', 'lineA4\n'),
    new SourceNode(1, 0, 'fileB', 'lineB1\n'),
    new SourceNode(2, 0, 'fileB', 'lineB2\n'),
    'gen2\n',
  ]);
  var expectedMap = node.toStringWithSourceMap({
    file: 'fileGen',
  }).map;
  expectedMap.setSourceContent('fileX', 'lineX1\nlineX2\n');
  expectedMap.setSourceContent('fileB', 'lineB1\nlineB2\n');
  expectedMap = expectedMap.toJSON();

  // apply source map "mapStep1" to "mapStep2"
  var generator = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(mapStep2)
  );
  generator.applySourceMap(new SourceMapConsumer(mapStep1));
  var actualMap = generator.toJSON();

  util.assertEqualMaps(assert, actualMap, expectedMap);
});

test('applySourceMap throws when file is missing', () => {
  var map = new SourceMapGenerator({
    file: 'test.js',
  });
  var map2 = new SourceMapGenerator();
  assert.throws(function () {
    map.applySourceMap(new SourceMapConsumer(map2.toJSON()));
  });
});

// applySourceMap() used to throw '"b.js" is not in the SourceMap.' for an
// indexed map with a source without content:
// IndexedSourceMapConsumer#sourceContentFor() throws for such a source
// unless asked to return null.
test('applySourceMap with an indexed map and a source without content', () => {
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'bundle.js',
  });
  generator.addMapping({
    generated: { line: 2, column: 0 },
    original: { line: 2, column: 2 },
    source: 'bundle.js',
  });
  generator.applySourceMap(
    new SourceMapConsumer(indexedMapForGenerator({})),
    'bundle.js'
  );
  var json = generator.toJSON();
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.sourcesContent, ['A', null]);
});

test('the two additional parameters of applySourceMap', () => {
  // Assume the following directory structure:
  //
  // http://foo.org/
  //   bar.coffee
  //   app/
  //     coffee/
  //       foo.coffee
  //     temp/
  //       bundle.js
  //       temp_maps/
  //         bundle.js.map
  //     public/
  //       bundle.min.js
  //       bundle.min.js.map
  //
  // http://www.example.com/
  //   baz.coffee

  var bundleMap = new SourceMapGenerator({
    file: 'bundle.js',
  });
  bundleMap.addMapping({
    generated: { line: 3, column: 3 },
    original: { line: 2, column: 2 },
    source: '../../coffee/foo.coffee',
  });
  bundleMap.setSourceContent('../../coffee/foo.coffee', 'foo coffee');
  bundleMap.addMapping({
    generated: { line: 13, column: 13 },
    original: { line: 12, column: 12 },
    source: '/bar.coffee',
  });
  bundleMap.setSourceContent('/bar.coffee', 'bar coffee');
  bundleMap.addMapping({
    generated: { line: 23, column: 23 },
    original: { line: 22, column: 22 },
    source: 'http://www.example.com/baz.coffee',
  });
  bundleMap.setSourceContent('http://www.example.com/baz.coffee', 'baz coffee');
  bundleMap = new SourceMapConsumer(bundleMap.toJSON());

  var minifiedMap = new SourceMapGenerator({
    file: 'bundle.min.js',
    sourceRoot: '..',
  });
  minifiedMap.addMapping({
    generated: { line: 1, column: 1 },
    original: { line: 3, column: 3 },
    source: 'temp/bundle.js',
  });
  minifiedMap.addMapping({
    generated: { line: 11, column: 11 },
    original: { line: 13, column: 13 },
    source: 'temp/bundle.js',
  });
  minifiedMap.addMapping({
    generated: { line: 21, column: 21 },
    original: { line: 23, column: 23 },
    source: 'temp/bundle.js',
  });
  minifiedMap = new SourceMapConsumer(minifiedMap.toJSON());

  var expectedMap = function (sources) {
    var map = new SourceMapGenerator({
      file: 'bundle.min.js',
      sourceRoot: '..',
    });
    map.addMapping({
      generated: { line: 1, column: 1 },
      original: { line: 2, column: 2 },
      source: sources[0],
    });
    map.setSourceContent(sources[0], 'foo coffee');
    map.addMapping({
      generated: { line: 11, column: 11 },
      original: { line: 12, column: 12 },
      source: sources[1],
    });
    map.setSourceContent(sources[1], 'bar coffee');
    map.addMapping({
      generated: { line: 21, column: 21 },
      original: { line: 22, column: 22 },
      source: sources[2],
    });
    map.setSourceContent(sources[2], 'baz coffee');
    return map.toJSON();
  };

  var actualMap = function (aSourceMapPath) {
    var map = SourceMapGenerator.fromSourceMap(minifiedMap);
    // Note that relying on `bundleMap.file` (which is simply 'bundle.js')
    // instead of supplying the second parameter wouldn't work here.
    map.applySourceMap(bundleMap, '../temp/bundle.js', aSourceMapPath);
    return map.toJSON();
  };

  util.assertEqualMaps(
    assert,
    actualMap('../temp/temp_maps'),
    expectedMap([
      'coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  util.assertEqualMaps(
    assert,
    actualMap('/app/temp/temp_maps'),
    expectedMap([
      '/app/coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  util.assertEqualMaps(
    assert,
    actualMap('http://foo.org/app/temp/temp_maps'),
    expectedMap([
      'http://foo.org/app/coffee/foo.coffee',
      'http://foo.org/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  // If the third parameter is omitted or set to the current working
  // directory we get incorrect source paths:

  util.assertEqualMaps(
    assert,
    actualMap(),
    expectedMap([
      '../coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  util.assertEqualMaps(
    assert,
    actualMap(''),
    expectedMap([
      '../coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  util.assertEqualMaps(
    assert,
    actualMap('.'),
    expectedMap([
      '../coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );

  util.assertEqualMaps(
    assert,
    actualMap('./'),
    expectedMap([
      '../coffee/foo.coffee',
      '/bar.coffee',
      'http://www.example.com/baz.coffee',
    ])
  );
});

test('applySourceMap name handling', () => {
  // Imagine some CoffeeScript code being compiled into JavaScript and then
  // minified.

  var assertName = function (coffeeName, jsName, expectedName) {
    var minifiedMap = new SourceMapGenerator({
      file: 'test.js.min',
    });
    minifiedMap.addMapping({
      generated: { line: 1, column: 4 },
      original: { line: 1, column: 4 },
      source: 'test.js',
      name: jsName,
    });

    var coffeeMap = new SourceMapGenerator({
      file: 'test.js',
    });
    coffeeMap.addMapping({
      generated: { line: 1, column: 4 },
      original: { line: 1, column: 0 },
      source: 'test.coffee',
      name: coffeeName,
    });

    minifiedMap.applySourceMap(new SourceMapConsumer(coffeeMap.toJSON()));

    new SourceMapConsumer(minifiedMap.toJSON()).eachMapping(function (mapping) {
      assert.equal(mapping.name, expectedName);
    });
  };

  // `foo = 1` -> `var foo = 1;` -> `var a=1`
  // CoffeeScript doesn’t rename variables, so there’s no need for it to
  // provide names in its source maps. Minifiers do rename variables and
  // therefore do provide names in their source maps. So that name should be
  // retained if the original map lacks names.
  assertName(null, 'foo', 'foo');

  // `foo = 1` -> `var coffee$foo = 1;` -> `var a=1`
  // Imagine that CoffeeScript prefixed all variables with `coffee$`. Even
  // though the minifier then also provides a name, the original name is
  // what corresponds to the source.
  assertName('foo', 'coffee$foo', 'foo');

  // `foo = 1` -> `var coffee$foo = 1;` -> `var coffee$foo=1`
  // Minifiers can turn off variable mangling. Then there’s no need to
  // provide names in the source map, but the names from the original map are
  // still needed.
  assertName('foo', null, 'foo');

  // `foo = 1` -> `var foo = 1;` -> `var foo=1`
  // No renaming at all.
  assertName(null, null, null);
});

test('sorting with duplicate generated mappings', () => {
  var map = new SourceMapGenerator({
    file: 'test.js',
  });
  map.addMapping({
    generated: { line: 3, column: 0 },
    original: { line: 2, column: 0 },
    source: 'a.js',
  });
  map.addMapping({
    generated: { line: 2, column: 0 },
  });
  map.addMapping({
    generated: { line: 2, column: 0 },
  });
  map.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });

  util.assertEqualMaps(assert, map.toJSON(), {
    version: 3,
    file: 'test.js',
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA;A;AACA',
  });
});

test('ignore duplicate mappings.', () => {
  var init = { file: 'min.js', sourceRoot: '/the/root' };
  var map1, map2;

  // null original source location
  var nullMapping1 = {
    generated: { line: 1, column: 0 },
  };
  var nullMapping2 = {
    generated: { line: 2, column: 2 },
  };

  map1 = new SourceMapGenerator(init);
  map2 = new SourceMapGenerator(init);

  map1.addMapping(nullMapping1);
  map1.addMapping(nullMapping1);

  map2.addMapping(nullMapping1);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());

  map1.addMapping(nullMapping2);
  map1.addMapping(nullMapping1);

  map2.addMapping(nullMapping2);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());

  // original source location
  var srcMapping1 = {
    generated: { line: 1, column: 0 },
    original: { line: 11, column: 0 },
    source: 'srcMapping1.js',
  };
  var srcMapping2 = {
    generated: { line: 2, column: 2 },
    original: { line: 11, column: 0 },
    source: 'srcMapping2.js',
  };

  map1 = new SourceMapGenerator(init);
  map2 = new SourceMapGenerator(init);

  map1.addMapping(srcMapping1);
  map1.addMapping(srcMapping1);

  map2.addMapping(srcMapping1);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());

  map1.addMapping(srcMapping2);
  map1.addMapping(srcMapping1);

  map2.addMapping(srcMapping2);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());

  // full original source and name information
  var fullMapping1 = {
    generated: { line: 1, column: 0 },
    original: { line: 11, column: 0 },
    source: 'fullMapping1.js',
    name: 'fullMapping1',
  };
  var fullMapping2 = {
    generated: { line: 2, column: 2 },
    original: { line: 11, column: 0 },
    source: 'fullMapping2.js',
    name: 'fullMapping2',
  };

  map1 = new SourceMapGenerator(init);
  map2 = new SourceMapGenerator(init);

  map1.addMapping(fullMapping1);
  map1.addMapping(fullMapping1);

  map2.addMapping(fullMapping1);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());

  map1.addMapping(fullMapping2);
  map1.addMapping(fullMapping1);

  map2.addMapping(fullMapping2);

  util.assertEqualMaps(assert, map1.toJSON(), map2.toJSON());
});

test('github issue #72, check for duplicate names or sources', () => {
  var map = new SourceMapGenerator({
    file: 'test.js',
  });
  map.addMapping({
    generated: { line: 1, column: 1 },
    original: { line: 2, column: 2 },
    source: 'a.js',
    name: 'foo',
  });
  map.addMapping({
    generated: { line: 3, column: 3 },
    original: { line: 4, column: 4 },
    source: 'a.js',
    name: 'foo',
  });
  util.assertEqualMaps(assert, map.toJSON(), {
    version: 3,
    file: 'test.js',
    sources: ['a.js'],
    names: ['foo'],
    mappings: 'CACEA;;GAEEA',
  });
});

test('setting sourcesContent to null when already null', () => {
  var smg = new SourceMapGenerator({ file: 'foo.js' });
  assert.doesNotThrow(function () {
    smg.setSourceContent('bar.js', null);
  });
});

test('applySourceMap with unexact match', () => {
  var map1 = new SourceMapGenerator({
    file: 'bundled-source',
  });
  map1.addMapping({
    generated: { line: 1, column: 4 },
    original: { line: 1, column: 4 },
    source: 'transformed-source',
  });
  map1.addMapping({
    generated: { line: 2, column: 4 },
    original: { line: 2, column: 4 },
    source: 'transformed-source',
  });

  var map2 = new SourceMapGenerator({
    file: 'transformed-source',
  });
  map2.addMapping({
    generated: { line: 2, column: 0 },
    original: { line: 1, column: 0 },
    source: 'original-source',
  });

  var expectedMap = new SourceMapGenerator({
    file: 'bundled-source',
  });
  expectedMap.addMapping({
    generated: { line: 1, column: 4 },
    original: { line: 1, column: 4 },
    source: 'transformed-source',
  });
  expectedMap.addMapping({
    generated: { line: 2, column: 4 },
    original: { line: 1, column: 0 },
    source: 'original-source',
  });

  map1.applySourceMap(new SourceMapConsumer(map2.toJSON()));

  util.assertEqualMaps(assert, map1.toJSON(), expectedMap.toJSON());
});

test("applySourceMap takes the source file from an indexed map's `file`", () => {
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'bundle.js',
  });
  generator.applySourceMap(
    new SourceMapConsumer({
      version: 3,
      file: 'bundle.js',
      sections: [
        {
          offset: { line: 0, column: 0 },
          map: {
            version: 3,
            sources: ['a.js'],
            sourcesContent: ['A'],
            names: [],
            mappings: 'AAAA',
          },
        },
      ],
    })
  );
  assert.deepEqual(generator.toJSON().sources, ['a.js']);
});

test('issue #192', () => {
  var generator = new SourceMapGenerator();
  generator.addMapping({
    source: 'a.js',
    generated: { line: 1, column: 10 },
    original: { line: 1, column: 10 },
  });
  generator.addMapping({
    source: 'b.js',
    generated: { line: 1, column: 10 },
    original: { line: 2, column: 20 },
  });

  var consumer = new SourceMapConsumer(generator.toJSON());

  var n = 0;
  consumer.eachMapping(function () {
    n++;
  });

  assert.equal(
    n,
    2,
    'Should not de-duplicate mappings that have the same ' +
      'generated positions, but different original positions.'
  );
});

test('numeric names #231', () => {
  var generator = new SourceMapGenerator();
  generator.addMapping({
    source: 'a.js',
    generated: { line: 1, column: 10 },
    original: { line: 1, column: 10 },
    name: 8,
  });
  var map = generator.toJSON();
  assert.ok(map, 'Adding a mapping with a numeric name did not throw');
  assert.equal(map.names.length, 1, 'Should have one name');
  assert.equal(map.names[0], '8', 'Should have the right name');
});

test('that we can create a generator from a source map with empty mappings', () => {
  var generator = new SourceMapGenerator();
  generator.addMapping({
    generated: { line: 1, column: 1 },
    original: null,
    source: null,
  });
  const originalMap = generator.toJSON();
  const consumer = new SourceMapConsumer(originalMap);
  const fromConsumer = SourceMapGenerator.fromSourceMap(consumer);
  const fromSourceMap = fromConsumer.toJSON();
  assert.ok(
    fromSourceMap,
    'Creating a generator from a map with only generated position did not throw'
  );
  assert.equal(fromSourceMap.mappings, originalMap.mappings);
});
test('.fromSourceMap copies a map with a negative generated column', () => {
  // It used to throw "Invalid mapping": the consumer kept the mapping at
  // column -1. D is -1, and E is +2 from there.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'D,EAAA',
  });
  assert.equal(
    SourceMapGenerator.fromSourceMap(consumer).toJSON().mappings,
    'CAAA'
  );
});

test('serializing large generated line gaps', () => {
  var map = new SourceMapGenerator({ file: 'min.js' });
  map.addMapping({ generated: { line: 1, column: 0 } });
  map.addMapping({ generated: { line: 3, column: 0 } });
  map.addMapping({ generated: { line: 1e6 + 3, column: 0 } });

  var mappings = map.toJSON().mappings;
  assert.equal(mappings.length, 3 + 2 + 1e6);
  assert.equal(mappings.slice(0, 4), 'A;;A');
  assert.equal(mappings.slice(-2), ';A');
  assert.equal(mappings.indexOf('A', 4), mappings.length - 1);
});

test('.fromSourceMap copies a map with a negative original line', () => {
  // It used to throw "Invalid mapping": the consumer kept the mapping at
  // original line 0 (-1 in the map). Now the mapping has no original
  // position, so it's copied as a generated column only.
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js'],
    names: [],
    mappings: 'AADA',
  });
  assert.equal(
    SourceMapGenerator.fromSourceMap(consumer).toJSON().mappings,
    'A'
  );
});

test('copying an indexed map with a large section offset into a generator', () => {
  // CVE-2026-93749: copying mappings from an indexed map with a large
  // section offset.line must not build the ';' run one rope node at a time.
  var consumer = new SourceMapConsumer({
    version: 3,
    sections: [
      {
        offset: { line: 1e7, column: 0 },
        map: { version: 3, sources: ['a.js'], names: [], mappings: 'AAAA' },
      },
    ],
  });
  var map = new SourceMapGenerator({ file: 'min.js' });
  consumer.eachMapping(function (m) {
    map.addMapping({
      generated: { line: m.generatedLine, column: m.generatedColumn },
      original: { line: m.originalLine, column: m.originalColumn },
      source: m.source,
    });
  });

  var mappings = map.toJSON().mappings;
  assert.equal(mappings.length, 1e7 + 4);
  assert.equal(mappings.slice(-5), ';AAAA');
});

test('SourceMapGenerator.applySourceMap passes source-less mappings through unchanged', () => {
  // Inner map: x.js → y.js
  var inner = new SourceMapGenerator({ file: 'x.js' });
  inner.addMapping({
    source: 'y.js',
    original: { line: 1, column: 0 },
    generated: { line: 1, column: 0 },
  });
  var innerConsumer = new SourceMapConsumer(inner.toJSON());

  // Outer generator has a source-less mapping alongside an x.js mapping.
  var outer = new SourceMapGenerator({ file: 'foo.js' });
  outer.addMapping({ generated: { line: 1, column: 0 } }); // source-less
  outer.addMapping({
    source: 'x.js',
    original: { line: 1, column: 0 },
    generated: { line: 1, column: 5 },
  });

  outer.applySourceMap(innerConsumer);

  var result = new SourceMapConsumer(outer.toJSON());
  var seen = [];
  result.eachMapping(function (m) {
    seen.push({ gc: m.generatedColumn, src: m.source });
  });
  assert.deepStrictEqual(seen, [
    { gc: 0, src: null }, // source-less mapping survives unchanged
    { gc: 5, src: 'y.js' }, // x.js mapping got transformed via inner
  ]);
});

test('adding invalid mappings with ignoreInvalidMapping', () => {
  var map = new SourceMapGenerator({
    file: 'generated-foo.js',
    sourceRoot: '.',
    ignoreInvalidMapping: true,
  });

  // Capture console.warn so the warning paths execute without leaking output.
  var originalWarn = console.warn;
  var warnings = [];
  console.warn = function (msg) {
    warnings.push(msg);
  };
  try {
    // Hits the original.line/column-not-numbers warn branch.
    assert.doesNotThrow(function () {
      map.addMapping({
        generated: { line: 1, column: 1 },
        original: { line: null, column: null },
        source: 'a.js',
      });
    });

    // Hits the generic invalid-mapping warn branch.
    assert.doesNotThrow(function () {
      map.addMapping({
        generated: { line: 1, column: 1 },
        original: { line: 1, column: 1 },
      });
    });
  } finally {
    console.warn = originalWarn;
  }

  assert.equal(warnings.length, 2);
  assert.match(
    warnings[0],
    /original\.line and original\.column are not numbers/
  );
  assert.match(warnings[1], /Invalid mapping/);

  // The skipped mappings should not have produced any output.
  var serialized = JSON.parse(map.toString());
  assert.equal(serialized.mappings, '');
});

test('.toJSON() leaves out ignoreList when no source is ignored', () => {
  var json = SourceMapGenerator.fromSourceMap(
    new SourceMapConsumer(util.testMap)
  ).toJSON();
  assert.equal('ignoreList' in json, false);
});

test('.fromSourceMap keeps ignored sources ignored when it reorders sources', () => {
  // The generator lists sources in the order the mappings use them, so
  // vendor.js comes first here.
  var consumer = new SourceMapConsumer({
    version: 3,
    sourceRoot: '/root',
    sources: ['app.js', 'vendor.js', 'lib.js'],
    names: [],
    mappings: 'ACAA,CDAA,CEAA',
    ignoreList: [1, 2],
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepEqual(json.sources, ['vendor.js', 'app.js', 'lib.js']);
  assert.deepEqual(json.ignoreList, [0, 2]);
});

test('.fromSourceMap accepts a consumer without ignoreList', () => {
  // Such as one from a version of source-map-js before ignoreList.
  var consumer = new SourceMapConsumer(util.testMap);
  delete consumer.ignoreList;
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.equal('ignoreList' in json, false);
});

test('.fromSourceMap keeps the right sources ignored with a relative sourceRoot', () => {
  // The generator stores sources relative to the sourceRoot. Applying it
  // twice would turn src/vendor.js into vendor.js, the other source.
  [[0], [1], [0, 1]].forEach(function (ignoreList) {
    var consumer = new SourceMapConsumer({
      version: 3,
      sourceRoot: 'src',
      sources: ['src/vendor.js', 'vendor.js'],
      names: [],
      mappings: 'AAAA,CCAA',
      ignoreList: ignoreList,
    });
    var generator = SourceMapGenerator.fromSourceMap(consumer);
    var json = generator.toJSON();
    assert.deepEqual(json.sources, ['src/vendor.js', 'vendor.js']);
    assert.deepEqual(json.ignoreList, ignoreList);
    assert.deepEqual(
      SourceMapConsumer.fromSourceMap(generator).ignoreList,
      ignoreList
    );
  });
});

test('.fromSourceMap merges a repeated source, ignored if any copy is', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['a.js', 'a.js', 'b.js'],
    names: [],
    mappings: 'AAAA,CCAA,CCAA',
    ignoreList: [1],
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepEqual(json.sources, ['a.js', 'b.js']);
  assert.deepEqual(json.ignoreList, [0]);
});

test('private fields other packages write to keep working', () => {
  // Vue's compiler (packages/compiler-core/src/codegen.ts in
  // https://github.com/vuejs/core) skips addMapping() and writes here.
  const map = new SourceMapGenerator();
  map.setSourceContent('a.vue', 'content');
  map._sources.add('a.vue');
  if (!map._names.has('foo')) map._names.add('foo');
  map._mappings.add({
    originalLine: 1,
    originalColumn: 0,
    generatedLine: 1,
    generatedColumn: 0,
    source: 'a.vue',
    name: 'foo',
  });
  map._mappings.add({
    originalLine: 2,
    originalColumn: 4,
    generatedLine: 2,
    generatedColumn: 2,
    source: 'a.vue',
    name: null,
  });
  map._sourceRoot = 'root';
  map._file = 'out.js';
  assert.deepStrictEqual(map.toJSON(), {
    version: 3,
    sources: ['a.vue'],
    names: ['foo'],
    mappings: 'AAAAA;EACI',
    file: 'out.js',
    sourceRoot: 'root',
    sourcesContent: ['content'],
  });
});

test('serializing mappings that cross a buffer boundary with a line gap', () => {
  var map = new SourceMapGenerator();
  for (var column = 0; column < 16300; column++) {
    map.addMapping({ generated: { line: 1, column: column } });
  }
  map.addMapping({ generated: { line: 60, column: 16 } });
  map.addMapping({ generated: { line: 200, column: 0 } });
  assert.strictEqual(
    map.toJSON().mappings,
    'A' + ',C'.repeat(16299) + ';'.repeat(59) + 'gB' + ';'.repeat(140) + 'A'
  );
});

test('addMapping adds a repeated source to the set applySourceMap made', () => {
  var map = new SourceMapGenerator({ file: 'out.js' });
  map.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });
  // Maps a.js to b.js, and replaces map._sources with a set without a.js.
  map.applySourceMap(
    new SourceMapConsumer({
      version: 3,
      file: 'a.js',
      sources: ['b.js'],
      names: [],
      mappings: 'AAAA',
    }),
    'a.js'
  );
  map.addMapping({
    generated: { line: 2, column: 0 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });
  assert.deepStrictEqual(map.toJSON().sources, ['b.js', 'a.js']);
});

test('addMapping() reads generated as util.getArg() did', () => {
  var generator = new SourceMapGenerator();
  assert.throws(() => generator.addMapping({}), {
    message: '"generated" is a required argument.',
  });
  assert.throws(() => generator.addMapping(undefined), TypeError);
  assert.throws(() => generator.addMapping('x'), TypeError);
  // An explicit undefined passes the check and fails validation instead.
  assert.throws(
    () => generator.addMapping({ generated: undefined }),
    /^Error: Invalid mapping/
  );
  // An inherited generated counts.
  generator.addMapping(Object.create({ generated: { line: 1, column: 0 } }));
  assert.strictEqual(generator.toJSON().mappings, 'A');
});

test('columnar sorting matches lexicographical source, original, name, and null order', () => {
  var inputs = [
    // Register 'z.js' before 'a.js' and 'zName' before 'aName' so sourceIdx/nameIdx
    // order is the reverse of lexicographical string order.
    {
      generated: { line: 2, column: 5 },
      original: { line: 1, column: 0 },
      source: 'z.js',
      name: 'zName',
    },
    // Same generated position (1, 4) with every tie-breaker combination:
    // null source, 'z.js', 'a.js', originalLine, originalColumn, null name, 'zName', 'aName', and exact duplicate.
    { generated: { line: 1, column: 4 } },
    {
      generated: { line: 1, column: 4 },
      original: { line: 3, column: 0 },
      source: 'z.js',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 4, column: 0 },
      source: 'a.js',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 2, column: 10 },
      source: 'a.js',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 2, column: 5 },
      source: 'a.js',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 2, column: 5 },
      source: 'a.js',
      name: 'zName',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 2, column: 5 },
      source: 'a.js',
      name: 'aName',
    },
    {
      generated: { line: 1, column: 4 },
      original: { line: 2, column: 5 },
      source: 'a.js',
      name: 'aName',
    },
    { generated: { line: 1, column: 4 } },
  ];
  // Add >20 out-of-order mappings to exercise both partition branches in columnar quicksort.
  for (var col = 30; col >= 6; col--) {
    inputs.push({
      generated: { line: 1, column: col },
      original: { line: 1, column: col },
      source: col % 2 === 0 ? 'z.js' : 'a.js',
      name: col % 3 === 0 ? 'aName' : 'zName',
    });
  }

  var gen = new SourceMapGenerator({ file: 'out.js', sourceRoot: 'src' });
  var objGen = new SourceMapGenerator({ file: 'out.js', sourceRoot: 'src' });
  objGen._mappings._materialize();

  for (var i = 0; i < inputs.length; i++) {
    gen.addMapping(inputs[i]);
    objGen.addMapping(inputs[i]);
  }

  assert.strictEqual(gen._mappings._objectMode, false);
  var columnarStr = gen.toString();
  var columnarJson = gen.toJSON();
  assert.strictEqual(columnarStr, JSON.stringify(columnarJson));
  assert.strictEqual(columnarStr, objGen.toString());
  assert.deepStrictEqual(columnarJson, objGen.toJSON());

  // At (1, 4), sorted order in MappingList must be:
  // a.js (2,5,'aName') x2, a.js (2,5,'zName'), a.js (2,5,null), a.js (2,10,null), a.js (4,0,null), z.js (3,0,null), null source x2.
  var atCol4 = gen._mappings
    .toArray()
    .filter(function (m) {
      return m.generatedLine === 1 && m.generatedColumn === 4;
    })
    .map(function (m) {
      return [m.source, m.originalLine, m.originalColumn, m.name];
    });
  assert.deepStrictEqual(atCol4, [
    ['a.js', 2, 5, 'aName'],
    ['a.js', 2, 5, 'aName'],
    ['a.js', 2, 5, 'zName'],
    ['a.js', 2, 5, null],
    ['a.js', 2, 10, null],
    ['a.js', 4, 0, null],
    ['z.js', 3, 0, null],
    [null, false, false, null],
    [null, false, false, null],
  ]);
});

test('toString() matches JSON.stringify(toJSON()) across optional fields and overrides', () => {
  var gen = new SourceMapGenerator({ file: 'bundle.js', sourceRoot: '/app' });
  gen.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'vendor.js',
    name: 'init',
  });
  gen.addMapping({
    generated: { line: 1, column: 100 },
    original: { line: 50, column: 80 },
    source: 'main.js',
    name: 'run',
  });
  gen.setSourceContent('vendor.js', 'function init() {\n  return "ok";\n}\n');
  gen._setIgnored('vendor.js');

  assert.strictEqual(gen.toString(), JSON.stringify(gen.toJSON()));

  // Subclass overriding toJSON() must be respected by toString().
  function CustomGenerator(args) {
    SourceMapGenerator.call(this, args);
  }
  CustomGenerator.prototype = Object.create(SourceMapGenerator.prototype);
  CustomGenerator.prototype.toJSON = function () {
    var json = SourceMapGenerator.prototype.toJSON.call(this);
    json.x_custom = [1, 2];
    return json;
  };
  var sub = new CustomGenerator({ file: 'sub.js' });
  sub.addMapping({ generated: { line: 1, column: 0 } });
  assert.strictEqual(sub.toString(), JSON.stringify(sub.toJSON()));
  assert.ok(sub.toString().includes('"x_custom":[1,2]'));

  // Non-string file falls back cleanly to JSON.stringify(toJSON()).
  var numericFileGen = new SourceMapGenerator({ file: 42 });
  numericFileGen.addMapping({ generated: { line: 1, column: 0 } });
  assert.strictEqual(
    numericFileGen.toString(),
    JSON.stringify(numericFileGen.toJSON())
  );
});

test('MappingList materialization, standalone usage, and >31-bit coordinates', () => {
  var MappingList = require('../lib/mapping-list').MappingList;
  var standalone = new MappingList();
  standalone.add({
    generatedLine: 2,
    generatedColumn: 0,
    originalLine: false,
    originalColumn: false,
    source: null,
    name: null,
  });
  standalone.add({
    generatedLine: 1,
    generatedColumn: 0,
    originalLine: 1,
    originalColumn: 0,
    source: 'a.js',
    name: null,
  });
  var seen = [];
  standalone.unsortedForEach(function (m) {
    seen.push(m.generatedLine);
  });
  assert.deepStrictEqual(seen, [2, 1]);
  assert.strictEqual(standalone.toArray()[0].generatedLine, 1);

  // Columnar capacity growth (>128 entries) + materialization via unsortedForEach / >31-bit coord.
  var genForEach = new SourceMapGenerator();
  genForEach.addMapping({ generated: { line: 1, column: 2 } });
  var visitedCols = [];
  genForEach._mappings.unsortedForEach(function (m) {
    visitedCols.push(m.generatedColumn);
  });
  assert.deepStrictEqual(visitedCols, [2]);
  assert.strictEqual(genForEach._mappings._objectMode, true);

  var gen = new SourceMapGenerator({ file: 'big.js' });
  for (var i = 0; i < 150; i++) {
    gen.addMapping({
      generated: { line: 1, column: i },
      original: { line: 1, column: i },
      source: 's.js',
      name: 'n' + (i % 20),
    });
  }
  assert.strictEqual(gen._mappings._objectMode, false);

  // Adding a 2^31 column switches to _objectMode and exercises _validateMapping valid branches.
  var twoTo31 = Math.pow(2, 31);
  gen.addMapping({
    generated: { line: 2, column: twoTo31 },
  });
  gen.addMapping({
    generated: { line: 3, column: twoTo31 },
    original: { line: 2, column: 0 },
    source: 's2.js',
    name: 'bigCol',
  });
  // Duplicate in _objectMode + line gap > 64 + buffer boundary in _objectMode.
  gen.addMapping({
    generated: { line: 3, column: twoTo31 },
    original: { line: 2, column: 0 },
    source: 's2.js',
    name: 'bigCol',
  });
  for (var c = 0; c < 4000; c++) {
    gen.addMapping({
      generated: { line: 4, column: c },
      original: { line: 1, column: c },
      source: 's2.js',
      name: 'n' + (c % 5),
    });
  }
  gen.addMapping({
    generated: { line: 100, column: 0 },
    original: { line: 1, column: 0 },
    source: 's.js',
  });
  assert.strictEqual(gen._mappings._objectMode, true);
  assert.strictEqual(gen.toString(), JSON.stringify(gen.toJSON()));
});

test('direct _mappings.add() and _sources replacement compatibility', () => {
  // Direct _mappings.add() keeps the caller's objects, also after _sources was
  // replaced.
  var ArraySet = require('../lib/array-set').ArraySet;
  var gen1 = new SourceMapGenerator();
  gen1._sources = new ArraySet();
  gen1._sources.add('custom.js');
  gen1._mappings.add({
    generatedLine: 1,
    generatedColumn: 0,
    originalLine: false,
    originalColumn: false,
    source: null,
    name: null,
  });
  gen1._mappings.add({
    generatedLine: 1,
    generatedColumn: 5,
    originalLine: 1,
    originalColumn: 0,
    source: 'custom.js',
    name: null,
  });
  assert.strictEqual(gen1._mappings._objectMode, true);
  assert.strictEqual(gen1.toJSON().mappings, 'A,KAAA');

  // Direct _mappings.add() with a source not yet in _sources throws if it's
  // never added, or succeeds once added.
  var gen2 = new SourceMapGenerator();
  gen2._mappings.add({
    generatedLine: 1,
    generatedColumn: 0,
    originalLine: 1,
    originalColumn: 0,
    source: 'late.js',
    name: 'lateName',
  });
  assert.strictEqual(gen2._mappings._objectMode, true);
  assert.throws(() => gen2.toString(), /"late\.js" is not in the set/);
  gen2._sources.add('late.js');
  assert.throws(() => gen2.toString(), /"lateName" is not in the set/);
  gen2._names.add('lateName');
  assert.strictEqual(gen2.toJSON().mappings, 'AAAAA');

  // A direct add() after addMapping() keeps the mappings added before it.
  var gen3 = new SourceMapGenerator();
  gen3.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'a.js',
    name: 'n',
  });
  gen3.addMapping({ generated: { line: 1, column: 4 } });
  assert.strictEqual(gen3._mappings._objectMode, false);
  gen3._mappings.add({
    generatedLine: 1,
    generatedColumn: 8,
    originalLine: 1,
    originalColumn: 2,
    source: 'a.js',
    name: null,
  });
  gen3.addMapping({
    generated: { line: 1, column: 2 },
    original: { line: 1, column: 1 },
    source: 'a.js',
  });
  assert.strictEqual(gen3.toJSON().mappings, 'AAAAA,EAAC,E,IAAC');
});

test('applySourceMap on columnar and object-mode generators, including custom consumers', () => {
  // Columnar generator with untouched named mappings + custom consumer without _parseMappings
  var gen = new SourceMapGenerator({ file: 'out.js', sourceRoot: 'root' });
  gen.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'keep.js',
    name: 'keepName',
  });
  gen.addMapping({
    generated: { line: 1, column: 5 },
    original: { line: 1, column: 2 },
    source: 'keep.js',
    name: 'keepName',
  });
  gen.addMapping({
    generated: { line: 1, column: 10 },
    original: { line: 1, column: 0 },
    source: 'mid.js',
    name: 'outerName',
  });
  gen.addMapping({
    generated: { line: 1, column: 15 },
    original: { line: 1, column: 4 },
    source: 'mid.js',
    name: 'outerName2',
  });
  gen.addMapping({
    generated: { line: 1, column: 20 },
    original: { line: 1, column: 8 },
    source: 'mid.js',
  });

  var customConsumer = {
    file: 'root/mid.js',
    sources: ['orig.js'],
    sourceContentFor: function () {
      return 'orig content';
    },
    originalPositionFor: function (pos) {
      if (pos.column === 0) {
        return { source: 'orig.js', line: 10, column: 1, name: 'innerName' };
      }
      if (pos.column === 4) {
        return { source: 'orig.js', line: 10, column: 5, name: 'innerName' };
      }
      return { source: 'orig.js', line: 10, column: 9, name: null };
    },
  };

  gen.applySourceMap(customConsumer, null, 'sub');
  assert.strictEqual(gen._mappings._objectMode, false);
  assert.deepStrictEqual(gen.toJSON().sources, ['keep.js', 'sub/orig.js']);
  assert.deepStrictEqual(gen.toJSON().names, ['keepName', 'innerName']);

  // Fallback mid-loop in _applySourceMapColumnar when consumer returns >31-bit line,
  // and subsequent applySourceMap in _objectMode.
  var genFallback = new SourceMapGenerator({
    file: 'out.js',
    sourceRoot: 'app',
  });
  genFallback.addMapping({ generated: { line: 1, column: 0 } });
  genFallback.addMapping({
    generated: { line: 1, column: 4 },
    original: { line: 1, column: 0 },
    source: 'mid.js',
    name: 'n1',
  });
  genFallback.addMapping({
    generated: { line: 1, column: 8 },
    original: { line: 2, column: 0 },
    source: 'mid.js',
    name: 'n2',
  });
  var hugeLine = Math.pow(2, 31) + 5;
  genFallback.applySourceMap(
    {
      file: 'app/mid.js',
      sources: [],
      sourceContentFor: function () {
        return null;
      },
      originalPositionFor: function (pos) {
        if (pos.line === 1) {
          return { source: 'leaf.js', line: 1, column: 0, name: 'a' };
        }
        return { source: 'leaf.js', line: hugeLine, column: 0, name: 'b' };
      },
    },
    'app/mid.js',
    'app/dir'
  );
  assert.strictEqual(genFallback._mappings._objectMode, true);
  assert.strictEqual(genFallback._mappings.toArray()[2].originalLine, hugeLine);

  // Now run applySourceMap again while already in _objectMode.
  genFallback.applySourceMap(
    {
      file: 'app/dir/leaf.js',
      sources: [],
      sourceContentFor: function () {
        return null;
      },
      originalPositionFor: function () {
        return { source: 'final.js', line: 3, column: 2, name: 'c' };
      },
    },
    'app/dir/leaf.js',
    'app/dir2'
  );
  assert.deepStrictEqual(genFallback.toJSON().sources, ['dir2/final.js']);
  assert.deepStrictEqual(genFallback.toJSON().names, ['c']);
});

test('SourceMapGenerator fallback when global Map and TextDecoder are unavailable', () => {
  var savedMap = global.Map;
  var savedTextDecoder = global.TextDecoder;
  var arraySetPath = require.resolve('../lib/array-set');
  var mappingListPath = require.resolve('../lib/mapping-list');
  var genPath = require.resolve('../lib/source-map-generator');
  var savedArraySet = require.cache[arraySetPath];
  var savedMappingList = require.cache[mappingListPath];
  var savedGen = require.cache[genPath];
  delete require.cache[arraySetPath];
  delete require.cache[mappingListPath];
  delete require.cache[genPath];
  global.Map = undefined;
  global.TextDecoder = undefined;
  try {
    var FallbackGenerator =
      require('../lib/source-map-generator').SourceMapGenerator;
    var consumer = new SourceMapConsumer({
      version: 3,
      file: 'bundle.js',
      sourceRoot: 'src',
      sources: ['a.js', 'b.js'],
      names: ['x'],
      mappings: 'AAAAA,CCAA,CDAA',
    });
    var copied = FallbackGenerator.fromSourceMap(consumer);
    assert.strictEqual(copied.toString(), JSON.stringify(copied.toJSON()));

    var outer = new FallbackGenerator({ file: 'out.js', sourceRoot: 'src' });
    outer.addMapping({
      generated: { line: 1, column: 0 },
      original: { line: 1, column: 0 },
      source: 'bundle.js',
    });
    outer.addMapping({
      generated: { line: 1, column: 4 },
      original: { line: 1, column: 1 },
      source: 'bundle.js',
    });
    outer.applySourceMap(consumer, 'src/bundle.js', 'maps');
    assert.strictEqual(outer.toString(), JSON.stringify(outer.toJSON()));
  } finally {
    global.Map = savedMap;
    global.TextDecoder = savedTextDecoder;
    require.cache[arraySetPath] = savedArraySet;
    require.cache[mappingListPath] = savedMappingList;
    require.cache[genPath] = savedGen;
  }
});

test('chunked MappingList handles duplicates and sorting across chunk boundaries', () => {
  var gen = new SourceMapGenerator({ file: 'chunked.js' });
  var objGen = new SourceMapGenerator({ file: 'chunked.js' });
  objGen._mappings._materialize();

  // Fill chunks 0 and 1 (32 + 128 entries): indices 0..159, then place an exact
  // duplicate at index 160 (start of chunk 2) and a same-column non-duplicate
  // at index 161.
  for (var i = 0; i < 160; i++) {
    var m = {
      generated: { line: 1, column: i },
      original: { line: 1, column: i },
      source: 'a.js',
      name: 'tok',
    };
    gen.addMapping(m);
    objGen.addMapping(m);
  }
  var dupAtBoundary = {
    generated: { line: 1, column: 159 },
    original: { line: 1, column: 159 },
    source: 'a.js',
    name: 'tok',
  };
  var nonDupAtBoundary = {
    generated: { line: 1, column: 159 },
    original: { line: 2, column: 0 },
    source: 'b.js',
    name: 'tok2',
  };
  gen.addMapping(dupAtBoundary);
  objGen.addMapping(dupAtBoundary);
  gen.addMapping(nonDupAtBoundary);
  objGen.addMapping(nonDupAtBoundary);

  assert.strictEqual(gen._mappings._chunks.length, 3);
  assert.strictEqual(gen.toString(), objGen.toString());

  // Unsorted mappings spanning every chunk size, up to the largest: the chunks
  // before it hold 32 + 128 + 512 + 2048 = 2720.
  var unsortedCol = new SourceMapGenerator({ file: 'unsorted-chunks.js' });
  var unsortedObj = new SourceMapGenerator({ file: 'unsorted-chunks.js' });
  unsortedObj._mappings._materialize();
  for (var k = 11000; k >= 1; k--) {
    var item = {
      generated: { line: (k % 17) + 1, column: k % 131 },
      original: { line: (k % 29) + 1, column: k % 97 },
      source: k % 2 === 0 ? 'z.js' : 'a.js',
      name: k % 3 === 0 ? 'nA' : null,
    };
    unsortedCol.addMapping(item);
    unsortedObj.addMapping(item);
  }
  assert.strictEqual(unsortedCol._mappings._objectMode, false);
  assert.strictEqual(unsortedCol._mappings._chunks.length, 6);
  assert.strictEqual(unsortedCol.toString(), unsortedObj.toString());

  // Empty generator applySourceMap keeps columnar mode intact.
  var emptyOuter = new SourceMapGenerator({ file: 'empty.js' });
  emptyOuter.applySourceMap(
    new SourceMapConsumer({
      version: 3,
      file: 'inner.js',
      sources: ['x.js'],
      names: [],
      mappings: 'AAAA',
    }),
    'inner.js'
  );
  assert.strictEqual(emptyOuter._mappings._objectMode, false);
  assert.strictEqual(emptyOuter.toJSON().mappings, '');
});

// A consumer whose methods answer the same but are not the built-in ones, so
// that the generator has to call them instead of copying the parsed rows.
function throughMethods(consumer) {
  var proto = SourceMapConsumer.prototype;
  consumer.eachMapping = function () {
    return proto.eachMapping.apply(this, arguments);
  };
  return consumer;
}

function mixedMap(sourceRoot) {
  return {
    version: 3,
    file: 'mid.js',
    sourceRoot: sourceRoot,
    // c.js has no mappings, and the last name is never used.
    sources: ['a.js', 'c.js', 'b.js'],
    sourcesContent: ['A', 'C', null],
    names: ['x', '', 'unused'],
    // Unmapped segments, two segments at one position, an empty line and names.
    mappings: 'AAAAA,CAACC,C,EECD;;AFAA,AACA,GECAD;A',
  };
}

test('fromSourceMap() gives the same map from the rows and from the methods', () => {
  [undefined, '', '/src', 'src', 'http://x.com/'].forEach(function (root) {
    var fromRows = SourceMapGenerator.fromSourceMap(
      new SourceMapConsumer(mixedMap(root))
    );
    var fromMethods = SourceMapGenerator.fromSourceMap(
      throughMethods(new SourceMapConsumer(mixedMap(root)))
    );
    assert.deepStrictEqual(fromRows.toJSON(), fromMethods.toJSON());
    // b.js is the second source used.
    assert.equal(
      fromRows.toJSON().mappings,
      'AAAAA,CAACC,C,ECCD;;ADAA,AACA,GCCAD;A'
    );
    // Adding to the generator afterwards must find the sources and names.
    [fromRows, fromMethods].forEach(function (generator) {
      generator.addMapping({
        generated: { line: 9, column: 0 },
        original: { line: 1, column: 0 },
        source: 'a.js',
        name: 'x',
      });
    });
    assert.deepStrictEqual(fromRows.toJSON(), fromMethods.toJSON());
  });
});

test('fromSourceMap() still rejects a source that is empty relative to the sourceRoot', () => {
  var map = {
    version: 3,
    sourceRoot: '/a/',
    sources: ['/a/'],
    names: [],
    mappings: 'AAAA',
  };
  assert.throws(function () {
    SourceMapGenerator.fromSourceMap(new SourceMapConsumer(map));
  }, /Invalid mapping/);
});

test('applySourceMap() gives the same map from the rows and from the methods', () => {
  function outer(root) {
    var generator = new SourceMapGenerator({ file: 'o.js', sourceRoot: root });
    for (var line = 1; line < 6; line++) {
      // Backwards too: a lookup starts from where the last one ended.
      [0, 1, 2, 3, 4, 1, 0].forEach(function (column, i) {
        generator.addMapping({
          generated: { line: line, column: i },
          original: { line: line, column: column },
          source: i === 3 ? 'other.js' : 'mid.js',
          name: i % 2 ? 'kept' : null,
        });
      });
    }
    return generator;
  }
  [undefined, '/src'].forEach(function (root) {
    [undefined, 'maps', 'http://x.com/m'].forEach(function (path) {
      var fromRows = outer(root);
      fromRows.applySourceMap(
        new SourceMapConsumer(mixedMap(root)),
        'mid.js',
        path
      );
      var fromMethods = outer(root);
      fromMethods.applySourceMap(
        throughMethods(new SourceMapConsumer(mixedMap(root))),
        'mid.js',
        path
      );
      assert.deepStrictEqual(fromRows.toJSON(), fromMethods.toJSON());
    });
  });
});

test('applySourceMap() keeps a source that becomes empty', () => {
  function apply(consumer) {
    var generator = new SourceMapGenerator({ file: 'o.js', sourceRoot: '/a/' });
    [0, 1, 2].forEach(function (column) {
      generator.addMapping({
        generated: { line: 1, column: column },
        original: { line: 1, column: column },
        source: 'mid.js',
      });
    });
    generator.applySourceMap(consumer, 'mid.js');
    return generator.toJSON();
  }
  var map = {
    version: 3,
    sources: ['/a/x.js', '/a/', '/a/y.js'],
    names: [],
    mappings: 'AAAA,CCAA,CCAA',
  };
  var fromRows = apply(new SourceMapConsumer(map));
  assert.deepStrictEqual(fromRows.sources, ['x.js', '', 'y.js']);
  assert.deepStrictEqual(
    fromRows,
    apply(throughMethods(new SourceMapConsumer(map)))
  );
});

test('fromSourceMap() and applySourceMap() call overridden consumer methods', () => {
  class Shifted extends BasicSourceMapConsumer {
    eachMapping(callback, context, order) {
      super.eachMapping(
        function (mapping) {
          mapping.originalLine += 10;
          callback.call(context, mapping);
        },
        null,
        order
      );
    }
    originalPositionFor(args) {
      var position = super.originalPositionFor(args);
      position.line += 20;
      return position;
    }
  }
  var consumer = new Shifted({
    version: 3,
    file: 'mid.js',
    sources: ['a.js'],
    names: [],
    mappings: 'AAAA',
  });

  var copied = SourceMapGenerator.fromSourceMap(consumer);
  assert.equal(copied.toJSON().mappings, 'AAUA');

  var generator = new SourceMapGenerator({ file: 'o.js' });
  generator.addMapping({
    generated: { line: 1, column: 0 },
    original: { line: 1, column: 0 },
    source: 'mid.js',
  });
  generator.applySourceMap(consumer);
  assert.equal(generator.toJSON().mappings, 'AAoBA');
});

test('applySourceMap() finds mappings on lines that are far apart, and in an empty map', () => {
  function apply(mappings, wrap) {
    var generator = new SourceMapGenerator({ file: 'o.js' });
    [1, 2, 90000, 90001, 90000, 1].forEach(function (line, i) {
      generator.addMapping({
        generated: { line: 1, column: i },
        original: { line: line, column: 5 },
        source: 'mid.js',
      });
    });
    generator.applySourceMap(
      wrap(
        new SourceMapConsumer({
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: mappings,
        })
      ),
      'mid.js'
    );
    return generator.toJSON();
  }
  function asIs(consumer) {
    return consumer;
  }

  var far = 'AAAA' + ';'.repeat(89999) + 'AACA,EACA,EACA';
  assert.deepStrictEqual(apply(far, asIs), apply(far, throughMethods));
  assert.deepStrictEqual(apply(far, asIs).sources, ['a.js', 'mid.js']);
  assert.deepStrictEqual(apply('', asIs), apply('', throughMethods));
});
