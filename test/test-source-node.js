/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var util = require('./util');
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;
var SourceMapConsumer = require('../lib/source-map-consumer').SourceMapConsumer;
var SourceNode = require('../lib/source-node').SourceNode;

function forEachNewline(fn) {
  return function () {
    ['\n', '\r\n'].forEach(function (nl) {
      fn(nl);
    });
  };
}

test('.add()', () => {
  var node = new SourceNode(null, null, null);

  // Adding a string works.
  node.add('function noop() {}');

  // Adding another source node works.
  node.add(new SourceNode(null, null, null));

  // Adding an array works.
  node.add([
    'function foo() {',
    new SourceNode(null, null, null, 'return 10;'),
    '}',
  ]);

  // Adding other stuff doesn't.
  assert.throws(function () {
    node.add({});
  });
  assert.throws(function () {
    node.add(function () {});
  });
});

test('.prepend()', () => {
  var node = new SourceNode(null, null, null);

  // Prepending a string works.
  node.prepend('function noop() {}');
  assert.equal(node.children[0], 'function noop() {}');
  assert.equal(node.children.length, 1);

  // Prepending another source node works.
  var empty = new SourceNode(null, null, null);
  node.prepend(empty);
  assert.equal(node.children[0], empty);
  assert.equal(node.children[1], 'function noop() {}');
  assert.equal(node.children.length, 2);

  // Prepending an array works.
  var returnTen = new SourceNode(null, null, null, 'return 10;');
  node.prepend(['function foo() {', returnTen, '}']);
  assert.equal(node.children[0], 'function foo() {');
  assert.equal(node.children[1], returnTen);
  assert.equal(node.children[2], '}');
  assert.equal(node.children[3], empty);
  assert.equal(node.children[4], 'function noop() {}');
  assert.equal(node.children.length, 5);

  // Prepending other stuff doesn't.
  assert.throws(function () {
    node.prepend({});
  });
  assert.throws(function () {
    node.prepend(function () {});
  });
});

test('.toString()', () => {
  assert.equal(
    new SourceNode(null, null, null, [
      'function foo() {',
      new SourceNode(null, null, null, 'return 10;'),
      '}',
    ]).toString(),
    'function foo() {return 10;}'
  );
});

test('.join()', () => {
  assert.equal(
    new SourceNode(null, null, null, ['a', 'b', 'c', 'd'])
      .join(', ')
      .toString(),
    'a, b, c, d'
  );
});

test('.walk()', () => {
  var node = new SourceNode(null, null, null, [
    '(function () {\n',
    '  ',
    new SourceNode(1, 0, 'a.js', ['someCall()']),
    ';\n',
    '  ',
    new SourceNode(2, 0, 'b.js', ['if (foo) bar()']),
    ';\n',
    '}());',
  ]);
  var expected = [
    { str: '(function () {\n', source: null, line: null, column: null },
    { str: '  ', source: null, line: null, column: null },
    { str: 'someCall()', source: 'a.js', line: 1, column: 0 },
    { str: ';\n', source: null, line: null, column: null },
    { str: '  ', source: null, line: null, column: null },
    { str: 'if (foo) bar()', source: 'b.js', line: 2, column: 0 },
    { str: ';\n', source: null, line: null, column: null },
    { str: '}());', source: null, line: null, column: null },
  ];
  var i = 0;
  node.walk(function (chunk, loc) {
    assert.equal(expected[i].str, chunk);
    assert.equal(expected[i].source, loc.source);
    assert.equal(expected[i].line, loc.line);
    assert.equal(expected[i].column, loc.column);
    i++;
  });
});

test('.replaceRight', () => {
  var node;

  // Not nested
  node = new SourceNode(null, null, null, 'hello world');
  node.replaceRight(/world/, 'universe');
  assert.equal(node.toString(), 'hello universe');

  // Nested
  node = new SourceNode(null, null, null, [
    new SourceNode(null, null, null, 'hey sexy mama, '),
    new SourceNode(null, null, null, 'want to kill all humans?'),
  ]);
  node.replaceRight(/kill all humans/, 'watch Futurama');
  assert.equal(node.toString(), 'hey sexy mama, want to watch Futurama?');
});

// https://github.com/7rulnik/source-map-js/issues/109
test('.replaceRight on a node without children', () => {
  var node = new SourceNode();
  assert.strictEqual(node.replaceRight(/x/, 'y'), node);
  assert.equal(node.toString(), '');

  // The replacement applies to an empty string.
  assert.equal(new SourceNode().replaceRight(/$/, ';').toString(), ';');

  // An empty node as the last child.
  node = new SourceNode(null, null, null, ['a', new SourceNode()]);
  node.replaceRight(/$/, ';');
  assert.equal(node.toString(), 'a;');
});

test(
  '.toStringWithSourceMap()',
  forEachNewline((nl) => {
    var node = new SourceNode(null, null, null, [
      '(function () {' + nl,
      '  ',
      new SourceNode(1, 0, 'a.js', 'someCall', 'originalCall'),
      new SourceNode(1, 8, 'a.js', '()'),
      ';' + nl,
      '  ',
      new SourceNode(2, 0, 'b.js', ['if (foo) bar()']),
      ';' + nl,
      '}());',
    ]);
    var result = node.toStringWithSourceMap({
      file: 'foo.js',
    });

    assert.equal(
      result.code,
      ['(function () {', '  someCall();', '  if (foo) bar();', '}());'].join(nl)
    );

    var map = result.map;
    var mapWithoutOptions = node.toStringWithSourceMap().map;

    assert.ok(
      map instanceof SourceMapGenerator,
      'map instanceof SourceMapGenerator'
    );
    assert.ok(
      mapWithoutOptions instanceof SourceMapGenerator,
      'mapWithoutOptions instanceof SourceMapGenerator'
    );
    assert.ok(!('file' in mapWithoutOptions));
    mapWithoutOptions._file = 'foo.js';
    util.assertEqualMaps(assert, map.toJSON(), mapWithoutOptions.toJSON());

    map = new SourceMapConsumer(map.toString());

    var actual;

    actual = map.originalPositionFor({
      line: 1,
      column: 4,
    });
    assert.equal(actual.source, null);
    assert.equal(actual.line, null);
    assert.equal(actual.column, null);

    actual = map.originalPositionFor({
      line: 2,
      column: 2,
    });
    assert.equal(actual.source, 'a.js');
    assert.equal(actual.line, 1);
    assert.equal(actual.column, 0);
    assert.equal(actual.name, 'originalCall');

    actual = map.originalPositionFor({
      line: 3,
      column: 2,
    });
    assert.equal(actual.source, 'b.js');
    assert.equal(actual.line, 2);
    assert.equal(actual.column, 0);

    actual = map.originalPositionFor({
      line: 3,
      column: 16,
    });
    assert.equal(actual.source, null);
    assert.equal(actual.line, null);
    assert.equal(actual.column, null);

    actual = map.originalPositionFor({
      line: 4,
      column: 2,
    });
    assert.equal(actual.source, null);
    assert.equal(actual.line, null);
    assert.equal(actual.column, null);
  })
);

test(
  '.fromStringWithSourceMap()',
  forEachNewline((nl) => {
    var testCode = util.testGeneratedCode.replace(/\n/g, nl);
    var node = SourceNode.fromStringWithSourceMap(
      testCode,
      new SourceMapConsumer(util.testMap)
    );

    var result = node.toStringWithSourceMap({
      file: 'min.js',
    });
    var map = result.map;
    var code = result.code;

    assert.equal(code, testCode);
    assert.ok(
      map instanceof SourceMapGenerator,
      'map instanceof SourceMapGenerator'
    );
    map = map.toJSON();
    assert.equal(map.version, util.testMap.version);
    assert.equal(map.file, util.testMap.file);
    assert.equal(map.mappings, util.testMap.mappings);
  })
);

test(
  '.fromStringWithSourceMap() empty map',
  forEachNewline((nl) => {
    var node = SourceNode.fromStringWithSourceMap(
      util.testGeneratedCode.replace(/\n/g, nl),
      new SourceMapConsumer(util.emptyMap)
    );
    var result = node.toStringWithSourceMap({
      file: 'min.js',
    });
    var map = result.map;
    var code = result.code;

    assert.equal(code, util.testGeneratedCode.replace(/\n/g, nl));
    assert.ok(
      map instanceof SourceMapGenerator,
      'map instanceof SourceMapGenerator'
    );
    map = map.toJSON();
    assert.equal(map.version, util.emptyMap.version);
    assert.equal(map.file, util.emptyMap.file);
    assert.equal(map.mappings.length, util.emptyMap.mappings.length);
    assert.equal(map.mappings, util.emptyMap.mappings);
  })
);

test(
  '.fromStringWithSourceMap() complex version',
  forEachNewline((nl) => {
    var input = new SourceNode(null, null, null, [
      '(function() {' + nl,
      '  var Test = {};' + nl,
      '  ',
      new SourceNode(1, 0, 'a.js', 'Test.A = { value: 1234 };' + nl),
      '  ',
      new SourceNode(2, 0, 'a.js', "Test.A.x = 'xyz';"),
      nl,
      '}());' + nl,
      '/* Generated Source */',
    ]);
    input = input.toStringWithSourceMap({
      file: 'foo.js',
    });

    var node = SourceNode.fromStringWithSourceMap(
      input.code,
      new SourceMapConsumer(input.map.toString())
    );

    var result = node.toStringWithSourceMap({
      file: 'foo.js',
    });
    var map = result.map;
    var code = result.code;

    assert.equal(code, input.code);
    assert.ok(
      map instanceof SourceMapGenerator,
      'map instanceof SourceMapGenerator'
    );
    map = map.toJSON();
    var inputMap = input.map.toJSON();
    util.assertEqualMaps(assert, map, inputMap);
  })
);

test('.fromStringWithSourceMap() with indexed map offset past end of code', () => {
  // CVE-2026-93749: a section offset.line far past the end of the code must
  // not make fromStringWithSourceMap add empty lines one at a time.
  var map = {
    version: 3,
    sections: [
      {
        offset: { line: 1e7, column: 0 },
        map: {
          version: 3,
          sources: ['a.js'],
          sourcesContent: ['a'],
          names: [],
          mappings: 'AAAA',
        },
      },
    ],
  };

  var node = SourceNode.fromStringWithSourceMap(
    'var x;\n',
    new SourceMapConsumer(map)
  );
  assert.equal(node.toString(), 'var x;\n');
  assert.ok(node.children.length < 10, node.children.length + ' children');
});

test('.fromStringWithSourceMap() with deeply nested indexed map', () => {
  // CVE-2026-93749: nested indexed maps used to make the sources lookup in
  // fromStringWithSourceMap exponential in the nesting depth.
  var map = {
    version: 3,
    sources: ['a.js'],
    sourcesContent: ['a'],
    names: [],
    mappings: 'AAAA',
  };
  for (var i = 0; i < 40; i++) {
    map = {
      version: 3,
      sections: [{ offset: { line: 0, column: 0 }, map: map }],
    };
  }

  var node = SourceNode.fromStringWithSourceMap(
    'var x;\n',
    new SourceMapConsumer(map)
  );
  assert.equal(node.toString(), 'var x;\n');
  var contents = {};
  node.walkSourceContents(function (source, content) {
    contents[source] = content;
  });
  assert.deepEqual(contents, { 'a.js': 'a' });
});

// .fromStringWithSourceMap() used to throw '"b.js" is not in the
// SourceMap.' for an indexed map with a source without content. It asks for
// the content of every source with sourceContentFor(), which throws for such
// a source on an IndexedSourceMapConsumer unless asked to return null.
// BasicSourceMapConsumer's returns null.
test('.fromStringWithSourceMap() with an indexed map and a source without content', () => {
  var map = {
    version: 3,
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
      {
        offset: { line: 1, column: 0 },
        map: { version: 3, sources: ['b.js'], names: [], mappings: 'AAAA' },
      },
    ],
  };

  var node = SourceNode.fromStringWithSourceMap(
    'a;\nb;\n',
    new SourceMapConsumer(map)
  );
  var json = node.toStringWithSourceMap().map.toJSON();
  assert.deepStrictEqual(json.sources, ['a.js', 'b.js']);
  assert.deepStrictEqual(json.sourcesContent, ['A', null]);
});

test('.fromStringWithSourceMap() third argument with code that has no original position', () => {
  // util.join() threw on the null source of an unmapped segment. Index maps
  // used to give such segments the source ".", which hid it for them.
  var map = {
    version: 3,
    sources: ['a.js'],
    sourcesContent: ['A'],
    names: [],
    mappings: 'A,CAAA',
  };
  [
    map,
    { version: 3, sections: [{ offset: { line: 0, column: 0 }, map: map }] },
  ].forEach(function (input) {
    var node = SourceNode.fromStringWithSourceMap(
      'xy',
      new SourceMapConsumer(input),
      'prefix'
    );
    var chunks = [];
    node.walk(function (chunk, original) {
      chunks.push([chunk, original.source]);
    });
    assert.deepStrictEqual(chunks, [
      ['x', null],
      ['y', 'prefix/a.js'],
    ]);
  });
});

test('.fromStringWithSourceMap() third argument', () => {
  // Assume the following directory structure:
  //
  // http://foo.org/
  //   app/
  //     coffee/
  //       foo.coffee
  //       coffeeBundle.js # Made from {foo,bar,baz}.coffee
  //       maps/
  //         coffeeBundle.js.map
  //     js/
  //       foo.js
  //     public/
  //       app.js # Made from {foo,coffeeBundle}.js
  //       app.js.map

  var coffeeBundle = new SourceNode(1, 0, 'foo.coffee', 'foo(coffee);\n');
  coffeeBundle.setSourceContent('foo.coffee', 'foo coffee');
  coffeeBundle = coffeeBundle.toStringWithSourceMap({
    file: 'foo.js',
    sourceRoot: '..',
  });

  var foo = new SourceNode(1, 0, 'foo.js', 'foo(js);');

  var test = function (relativePath, expectedSources) {
    var app = new SourceNode();
    app.add(
      SourceNode.fromStringWithSourceMap(
        coffeeBundle.code,
        new SourceMapConsumer(coffeeBundle.map.toString()),
        relativePath
      )
    );
    app.add(foo);
    var i = 0;
    app.walk(function (chunk, loc) {
      assert.equal(loc.source, expectedSources[i]);
      i++;
    });
    app.walkSourceContents(function (sourceFile, sourceContent) {
      assert.equal(sourceFile, expectedSources[0]);
      assert.equal(sourceContent, 'foo coffee');
    });
  };

  test('../coffee/maps', ['../coffee/foo.coffee', 'foo.js']);

  // If the third parameter is omitted or set to the current working
  // directory we get incorrect source paths:

  test(undefined, ['../foo.coffee', 'foo.js']);

  test('', ['../foo.coffee', 'foo.js']);

  test('.', ['../foo.coffee', 'foo.js']);

  test('./', ['../foo.coffee', 'foo.js']);
});

test(
  '.toStringWithSourceMap() merging duplicate mappings',
  forEachNewline((nl) => {
    var input = new SourceNode(null, null, null, [
      new SourceNode(1, 0, 'a.js', '(function'),
      new SourceNode(1, 0, 'a.js', '() {' + nl),
      '  ',
      new SourceNode(1, 0, 'a.js', 'var Test = '),
      new SourceNode(1, 0, 'b.js', '{};' + nl),
      new SourceNode(2, 0, 'b.js', 'Test'),
      new SourceNode(2, 0, 'b.js', '.A', 'A'),
      new SourceNode(2, 20, 'b.js', ' = { value: ', 'A'),
      '1234',
      new SourceNode(2, 40, 'b.js', ' };' + nl, 'A'),
      '}());' + nl,
      '/* Generated Source */',
    ]);
    input = input.toStringWithSourceMap({
      file: 'foo.js',
    });

    assert.equal(
      input.code,
      [
        '(function() {',
        '  var Test = {};',
        'Test.A = { value: 1234 };',
        '}());',
        '/* Generated Source */',
      ].join(nl)
    );

    var correctMap = new SourceMapGenerator({
      file: 'foo.js',
    });
    correctMap.addMapping({
      generated: { line: 1, column: 0 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    // Here is no need for a empty mapping,
    // because mappings ends at eol
    correctMap.addMapping({
      generated: { line: 2, column: 2 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 2, column: 13 },
      source: 'b.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 3, column: 0 },
      source: 'b.js',
      original: { line: 2, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 3, column: 4 },
      source: 'b.js',
      name: 'A',
      original: { line: 2, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 3, column: 6 },
      source: 'b.js',
      name: 'A',
      original: { line: 2, column: 20 },
    });
    // This empty mapping is required,
    // because there is a hole in the middle of the line
    correctMap.addMapping({
      generated: { line: 3, column: 18 },
    });
    correctMap.addMapping({
      generated: { line: 3, column: 22 },
      source: 'b.js',
      name: 'A',
      original: { line: 2, column: 40 },
    });
    // Here is no need for a empty mapping,
    // because mappings ends at eol

    var inputMap = input.map.toJSON();
    correctMap = correctMap.toJSON();
    util.assertEqualMaps(assert, inputMap, correctMap);
  })
);

test(
  '.toStringWithSourceMap() multi-line SourceNodes',
  forEachNewline((nl) => {
    var input = new SourceNode(null, null, null, [
      new SourceNode(
        1,
        0,
        'a.js',
        '(function() {' + nl + 'var nextLine = 1;' + nl + 'anotherLine();' + nl
      ),
      new SourceNode(2, 2, 'b.js', 'Test.call(this, 123);' + nl),
      new SourceNode(2, 2, 'b.js', "this['stuff'] = 'v';" + nl),
      new SourceNode(2, 2, 'b.js', 'anotherLine();' + nl),
      '/*' + nl + 'Generated' + nl + 'Source' + nl + '*/' + nl,
      new SourceNode(3, 4, 'c.js', 'anotherLine();' + nl),
      '/*' + nl + 'Generated' + nl + 'Source' + nl + '*/',
    ]);
    input = input.toStringWithSourceMap({
      file: 'foo.js',
    });

    assert.equal(
      input.code,
      [
        '(function() {',
        'var nextLine = 1;',
        'anotherLine();',
        'Test.call(this, 123);',
        "this['stuff'] = 'v';",
        'anotherLine();',
        '/*',
        'Generated',
        'Source',
        '*/',
        'anotherLine();',
        '/*',
        'Generated',
        'Source',
        '*/',
      ].join(nl)
    );

    var correctMap = new SourceMapGenerator({
      file: 'foo.js',
    });
    correctMap.addMapping({
      generated: { line: 1, column: 0 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 2, column: 0 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 3, column: 0 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 4, column: 0 },
      source: 'b.js',
      original: { line: 2, column: 2 },
    });
    correctMap.addMapping({
      generated: { line: 5, column: 0 },
      source: 'b.js',
      original: { line: 2, column: 2 },
    });
    correctMap.addMapping({
      generated: { line: 6, column: 0 },
      source: 'b.js',
      original: { line: 2, column: 2 },
    });
    correctMap.addMapping({
      generated: { line: 11, column: 0 },
      source: 'c.js',
      original: { line: 3, column: 4 },
    });

    var inputMap = input.map.toJSON();
    correctMap = correctMap.toJSON();
    util.assertEqualMaps(assert, inputMap, correctMap);
  })
);

test('.toStringWithSourceMap() with empty string', () => {
  var node = new SourceNode(1, 0, 'empty.js', '');
  var result = node.toStringWithSourceMap();
  assert.equal(result.code, '');
});

test(
  '.toStringWithSourceMap() with consecutive newlines',
  forEachNewline((nl) => {
    var input = new SourceNode(null, null, null, [
      '/***/' + nl + nl,
      new SourceNode(1, 0, 'a.js', "'use strict';" + nl),
      new SourceNode(2, 0, 'a.js', 'a();'),
    ]);
    input = input.toStringWithSourceMap({
      file: 'foo.js',
    });

    assert.equal(input.code, ['/***/', '', "'use strict';", 'a();'].join(nl));

    var correctMap = new SourceMapGenerator({
      file: 'foo.js',
    });
    correctMap.addMapping({
      generated: { line: 3, column: 0 },
      source: 'a.js',
      original: { line: 1, column: 0 },
    });
    correctMap.addMapping({
      generated: { line: 4, column: 0 },
      source: 'a.js',
      original: { line: 2, column: 0 },
    });

    var inputMap = input.map.toJSON();
    correctMap = correctMap.toJSON();
    util.assertEqualMaps(assert, inputMap, correctMap);
  })
);

test('setSourceContent with toStringWithSourceMap', () => {
  var aNode = new SourceNode(1, 1, 'a.js', 'a');
  aNode.setSourceContent('a.js', 'someContent');
  var node = new SourceNode(null, null, null, [
    '(function () {\n',
    '  ',
    aNode,
    '  ',
    new SourceNode(1, 1, 'b.js', 'b'),
    '}());',
  ]);
  node.setSourceContent('b.js', 'otherContent');
  var map = node.toStringWithSourceMap({
    file: 'foo.js',
  }).map;

  assert.ok(
    map instanceof SourceMapGenerator,
    'map instanceof SourceMapGenerator'
  );
  map = new SourceMapConsumer(map.toString());

  assert.equal(map.sources.length, 2);
  assert.equal(map.sources[0], 'a.js');
  assert.equal(map.sources[1], 'b.js');
  assert.equal(map.sourcesContent.length, 2);
  assert.equal(map.sourcesContent[0], 'someContent');
  assert.equal(map.sourcesContent[1], 'otherContent');
});

test('walkSourceContents', () => {
  var aNode = new SourceNode(1, 1, 'a.js', 'a');
  aNode.setSourceContent('a.js', 'someContent');
  var node = new SourceNode(null, null, null, [
    '(function () {\n',
    '  ',
    aNode,
    '  ',
    new SourceNode(1, 1, 'b.js', 'b'),
    '}());',
  ]);
  node.setSourceContent('b.js', 'otherContent');
  var results = [];
  node.walkSourceContents(function (sourceFile, sourceContent) {
    results.push([sourceFile, sourceContent]);
  });
  assert.equal(results.length, 2);
  assert.equal(results[0][0], 'a.js');
  assert.equal(results[0][1], 'someContent');
  assert.equal(results[1][0], 'b.js');
  assert.equal(results[1][1], 'otherContent');
});

test('from issue 258', () => {
  var node = new SourceNode();

  var reactCode =
    ';require(0);\n//# sourceMappingURL=/index.ios.map?platform=ios&dev=false&minify=true';

  var reactMap =
    '{"version":3,"file":"/index.ios.bundle?platform=ios&dev=false&minify=true","sections":[{"offset":{"line":0,"column":0},"map":{"version":3,"sources":["require-0.js"],"names":[],"mappings":"AAAA;","file":"require-0.js","sourcesContent":[";require(0);"]}}]}';

  node.add(
    SourceNode.fromStringWithSourceMap(
      reactCode,
      new SourceMapConsumer(reactMap)
    )
  );
});

test('no-arg constructor', () => {
  var node = new SourceNode();
  assert.equal(node.line, null);
  assert.equal(node.column, null);
  assert.equal(node.source, null);
  assert.equal(node.name, null);
  assert.equal(node.toString(), '');

  node.add('hello');
  assert.equal(node.toString(), 'hello');
});

test('empty strings are not added as chunks', () => {
  var node = new SourceNode(null, null, null, ['a', '', 'b']);
  node.add('');
  node.add(['', 'c']);
  assert.equal(node.join('-').toString(), 'a-b-c');
});

test('.toStringWithSourceMap() maps the switches between code with and without a source', () => {
  function mappings(chunks) {
    var seen = [];
    new SourceMapConsumer(
      new SourceNode(null, null, null, chunks)
        .toStringWithSourceMap({ file: 'out.js' })
        .map.toJSON()
    ).eachMapping(function (m) {
      seen.push([m.generatedColumn, m.source]);
    });
    return seen;
  }
  function mapped(code) {
    return new SourceNode(1, 0, 'a.js', code);
  }
  // Back to the same original position: it's mapped again.
  assert.deepStrictEqual(mappings([mapped('aa'), 'bb', mapped('cc')]), [
    [0, 'a.js'],
    [2, null],
    [4, 'a.js'],
  ]);
  // Several chunks without a source in a row: only the first is mapped.
  assert.deepStrictEqual(mappings([mapped('aa'), 'bb', 'cc', 'dd']), [
    [0, 'a.js'],
    [2, null],
  ]);
});

test('.fromStringWithSourceMap() sets content only for the sources that have it', () => {
  var node = SourceNode.fromStringWithSourceMap(
    'ab',
    new SourceMapConsumer({
      version: 3,
      sources: ['a.js', 'b.js'],
      sourcesContent: ['a', null],
      names: [],
      mappings: 'AAAA,CCAA',
    })
  );
  var seen = [];
  node.walkSourceContents(function (source, content) {
    seen.push([source, content]);
  });
  assert.deepStrictEqual(seen, [['a.js', 'a']]);
});

// The sources and the contents of a map made from one SourceNode for each
// source, after a round trip through .fromStringWithSourceMap().
function contentsAfterRoundTrip(contents) {
  var node = new SourceNode();
  Object.entries(contents).forEach(function (entry) {
    node.add(new SourceNode(1, 0, entry[0], 'x'));
    node.setSourceContent(entry[0], entry[1]);
  });
  var out = node.toStringWithSourceMap({ file: 'out.js' });
  var map = SourceNode.fromStringWithSourceMap(
    out.code,
    new SourceMapConsumer(out.map.toJSON())
  )
    .toStringWithSourceMap({ file: 'out.js' })
    .map.toJSON();
  return [map.sources, map.sourcesContent];
}

test('a source named $__proto__ keeps its content', () => {
  assert.deepStrictEqual(contentsAfterRoundTrip({ $__proto__: 'a' }), [
    ['$__proto__'],
    ['a'],
  ]);
});

// Known behavior: SourceNode loses the content of a source named exactly
// `__proto__`. Object.create(null) for `sourceContents` would keep it, but it
// makes fromStringWithSourceMap() about 2 times slower. If you find a way
// without a slowdown, update this test.
test('SourceNode loses the content of a source named __proto__', () => {
  assert.deepStrictEqual(
    contentsAfterRoundTrip({ ['__proto__']: 'a', $__proto__: 'b' }),
    [
      ['__proto__', '$__proto__'],
      [null, 'b'],
    ]
  );
});

test('.fromStringWithSourceMap() keeps the code when the map goes past its end', () => {
  // The map has mappings on lines 1, 5 and twice on line 5: all but the first
  // are past the end of the code.
  var node = SourceNode.fromStringWithSourceMap(
    'x\n',
    new SourceMapConsumer({
      version: 3,
      sources: ['a.js'],
      names: [],
      mappings: 'AAAA;;;;AACA,CAAC',
    })
  );
  assert.equal(node.toString(), 'x\n');
});

// [name, code, mappings, the mappings that are left for the code there is].
[
  ['one line of code', 'x', 'AAAA;AACA;AACA', 'AAAA'],
  ['two lines of code', 'x\ny', 'AAAA;AACA;AACA;AACA', 'AAAA;AACA'],
  ['no code', '', ';AAAA;AACA', ''],
  ['no code and no sources', '', ';A;A', ''],
].forEach(function (c) {
  test(
    '.fromStringWithSourceMap() adds nothing for lines past the end: ' + c[0],
    () => {
      var node = SourceNode.fromStringWithSourceMap(
        c[1],
        new SourceMapConsumer({
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: c[2],
        })
      );
      var out = node.toStringWithSourceMap({ file: 'out.js' });
      assert.equal(out.code, c[1]);
      assert.equal(out.map.toJSON().mappings, c[3]);
    }
  );
});

test('.fromStringWithSourceMap() uses the same mapping as originalPositionFor() when several share a position', () => {
  function lookups(map, code) {
    var consumer = new SourceMapConsumer(map);
    return code.split('\n').map(function (text, line) {
      return Array.from(text, function (_, column) {
        return consumer.originalPositionFor({ line: line + 1, column: column });
      });
    });
  }
  function check(code, map) {
    var out = SourceNode.fromStringWithSourceMap(
      code,
      new SourceMapConsumer(map)
    ).toStringWithSourceMap({ file: 'out.js' });
    assert.equal(out.code, code);
    assert.deepStrictEqual(
      lookups(out.map.toJSON(), code),
      lookups(map, code),
      map.mappings
    );
  }

  // From css-tree: at `@media` it writes the start of the rule and then the
  // end of `@import`, which has no source.
  check('@import "a";@media print{b{top:0}}', {
    version: 3,
    sources: ['a.css'],
    names: [],
    mappings: 'AAAA,YAAY,A,aAAa,C,CAAE,O',
  });

  // A name, two mappings without a source in a row, and one on the next line.
  check('ab\ncd', {
    version: 3,
    sources: ['a.js'],
    names: ['n'],
    mappings: 'AAAAA,A,A;A',
  });

  // Up to four mappings at column 2: without a source, from a.js or from b.js.
  // Each source has one original position.
  var kinds = [null, 0, 1];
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
  [0, 1, 2, 3, 4].forEach(function (length) {
    tied(length).forEach(function (sources) {
      var generator = new SourceMapGenerator({ file: 'out.js' });
      function add(column, source) {
        generator.addMapping({
          generated: { line: 1, column: column },
          original: source === null ? null : { line: source + 1, column: 5 },
          source: source === null ? null : ['a.js', 'b.js'][source],
        });
      }
      add(0, 0);
      sources.forEach(function (source) {
        add(2, source);
      });
      add(4, 1);
      check('abcdef', generator.toJSON());
    });
  });
});

test('.fromStringWithSourceMap() finds a source at the same position when a column is a string', () => {
  // The typings don't allow a string, but the generator takes it.
  var generator = new SourceMapGenerator({ file: 'out.js' });
  generator.addMapping({
    generated: { line: 1, column: 2 },
    original: { line: 1, column: 0 },
    source: 'a.js',
  });
  generator.addMapping({ generated: { line: 1, column: '2' } });
  var map = SourceNode.fromStringWithSourceMap(
    'abcd',
    SourceMapConsumer.fromSourceMap(generator)
  )
    .toStringWithSourceMap({ file: 'out.js' })
    .map.toJSON();
  assert.equal(
    new SourceMapConsumer(map).originalPositionFor({ line: 1, column: 2 })
      .source,
    'a.js'
  );
});

test('.fromStringWithSourceMap() does not change lookups in an index map', () => {
  function sources(map) {
    var consumer = new SourceMapConsumer(map);
    return [0, 1, 2].map(function (column) {
      return consumer.originalPositionFor({ line: 1, column: column }).source;
    });
  }
  function check(first, second, expected) {
    var map = {
      version: 3,
      sections: [
        {
          offset: { line: 0, column: 0 },
          map: { version: 3, sources: ['a.js'], names: [], mappings: first },
        },
        {
          offset: { line: 0, column: 1 },
          map: { version: 3, sources: ['b.js'], names: [], mappings: second },
        },
      ],
    };
    assert.deepStrictEqual(sources(map), expected);
    var out = SourceNode.fromStringWithSourceMap(
      'abc',
      new SourceMapConsumer(map)
    ).toStringWithSourceMap({ file: 'out.js' });
    assert.deepStrictEqual(sources(out.map.toJSON()), expected);
  }

  // Before the second section's first mapping, the last one of the first
  // section applies.
  check('AAAA,A', 'CAAA', ['a.js', 'a.js', 'b.js']);
  // The second section starts with a mapping without a source.
  check('AAAA', 'A,CAAA', ['a.js', null, 'b.js']);
  // The same, but the first section has a mapping with a source there.
  check('CAAA', 'A', [null, 'a.js', 'a.js']);
});
