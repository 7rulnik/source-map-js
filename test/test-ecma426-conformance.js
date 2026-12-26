/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Conformance with ECMA-426, the source map format standard:
 * https://tc39.es/ecma426/
 *
 * Where these tests come from:
 *
 * - 2026-05-09: written from an audit of this library against the ECMA-426
 *   draft. It found four gaps: `ignoreList`, `null` in `sources`, the VLQ
 *   value range and `url` in index map sections.
 * - 2026-11-19: extended after going through every decoding algorithm in the
 *   spec as of https://github.com/tc39/ecma426/commit/0230441 (2026-11-11):
 *   ParseSourceMap, DecodeSourceMap and the helpers it calls, DecodeMappings,
 *   VLQSignedValue, DecodeSourceMapSources and DecodeIndexSourceMap. Every
 *   step that tells a consumer what to do with its input has a test here,
 *   except the ones listed under "Not covered".
 * - 2026-12-14: SortMappings, added in
 *   https://github.com/tc39/ecma426/pull/282: mappings at the same generated
 *   position keep their order in `mappings`.
 *
 * Each test links the part of the spec it checks. There are four kinds:
 *
 * - `todo`: a gap. It fails today without failing the run. Drop `todo` once
 *   the library is fixed. A todo made with `major()` waits for a major
 *   release, because the fix would break what the README, the typings or the
 *   changelog promise, make maps that load today throw, or take away
 *   leniency that tools rely on: numbers read as strings, or a map with
 *   one stray comma keeping its mappings. Its reason says which, and the test
 *   runner prints it next to the test. A result that nothing promised can
 *   change in a patch, as the order of mappings at one position did.
 * - guard: already conformant, kept to catch regressions.
 * - lock-in: pins current non-conformant behaviour, so that fixing a gap
 *   fails a test as a reminder to drop the matching `todo`.
 * - deliberate difference: the library doesn't follow the spec on purpose, and
 *   the comment says why. The name of the test starts with "deliberate
 *   difference".
 *
 * Where the spec says "optionally report an error", throwing is one of the
 * allowed behaviours (https://tc39.es/ecma426/#sec-optional-errors). Tests
 * for those steps accept either a throw or the spec's fallback result.
 *
 * The spec counts lines and columns from 0. This library's API counts lines
 * from 1 and columns from 0.
 *
 * Not covered:
 *
 * - Retrieving source maps (sourceMappingURL comments, HTTP headers,
 *   fetching): this library doesn't do that.
 * - An empty `sourceRoot`. The spec turns "" into a "/" prefix, which makes
 *   every source root-relative. https://github.com/tc39/ecma426/pull/183,
 *   which added that step, says it matches mozilla/source-map, trace-mapping
 *   and Chrome, but mozilla/source-map and trace-mapping (whose comment cites
 *   Chromium) treat "" as no `sourceRoot`, and so does this library.
 * - Index maps nested in a section. The spec decodes a section's `map` as a
 *   regular source map, so a nested index map fails to decode and its section
 *   is skipped or the whole map rejected. This library supports nesting on
 *   purpose; see the nested index map tests in test-source-map-consumer.js.
 */

var test = require('node:test');
var assert = require('node:assert/strict');

var SourceMapConsumer = require('../lib/source-map-consumer').SourceMapConsumer;
var SourceMapGenerator =
  require('../lib/source-map-generator').SourceMapGenerator;
var encodeVLQ = require('./util').encodeVLQ;

function basicMap(fields) {
  return Object.assign(
    { version: 3, sources: ['a.js'], names: ['n'], mappings: 'AAAA' },
    fields
  );
}

function indexMap(sections) {
  return { version: 3, sections: sections };
}

// Decodes every mapping as
// [generatedLine, generatedColumn, source, originalLine, originalColumn, name].
function decode(map, sourceMapURL) {
  var consumer = new SourceMapConsumer(map, sourceMapURL);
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

// Options for a todo test whose fix needs a major release. `reason` says
// why. https://github.com/7rulnik/source-map-js/issues/139 lists them all.
function major(reason) {
  return { todo: 'needs a major release: ' + reason };
}

// For steps that "optionally report an error": the library may throw;
// otherwise `check` gets the result of `fn`.
function assertThrowsOr(fn, check) {
  var result;
  try {
    result = fn();
  } catch (error) {
    return;
  }
  check(result);
}

// ---------------------------------------------------------------------------
// 1. ignoreList
//    https://tc39.es/ecma426/#json-ignoreList
//    https://tc39.es/ecma426/#sec-DecodeSourceMapSources ([[Ignored]])
//    "Some browsers may also use the deprecated `x_google_ignoreList` field
//    if `ignoreList` is not present."
// ---------------------------------------------------------------------------

test('consumer should expose ignoreList from the source map', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sources: ['app.js', 'vendor.js'],
    names: [],
    mappings: '',
    ignoreList: [1],
  });
  assert.deepEqual(map.ignoreList, [1]);
});

test('consumer should fall back to x_google_ignoreList when ignoreList is absent', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sources: ['app.js', 'vendor.js'],
    names: [],
    mappings: '',
    x_google_ignoreList: [1],
  });
  assert.deepEqual(map.ignoreList, [1]);
});

test('generator should preserve ignoreList through fromSourceMap round-trip', () => {
  var consumer = new SourceMapConsumer({
    version: 3,
    sources: ['app.js', 'vendor.js'],
    names: [],
    mappings: '',
    ignoreList: [1],
  });
  var json = SourceMapGenerator.fromSourceMap(consumer).toJSON();
  assert.deepEqual(json.ignoreList, [json.sources.indexOf('vendor.js')]);
});

test('an empty ignoreList takes precedence over x_google_ignoreList', () => {
  var map = new SourceMapConsumer(
    basicMap({ ignoreList: [], x_google_ignoreList: [0] })
  );
  assert.deepEqual(map.ignoreList, []);
});

// Leniency beyond the spec: an `ignoreList` of null counts as absent. One
// that's present but malformed doesn't fall back to x_google_ignoreList.
test('a null ignoreList falls back to x_google_ignoreList', () => {
  var map = new SourceMapConsumer(
    basicMap({ ignoreList: null, x_google_ignoreList: [0] })
  );
  assert.deepEqual(map.ignoreList, [0]);
});

test('a malformed ignoreList does not fall back to x_google_ignoreList', () => {
  var map = new SourceMapConsumer(
    basicMap({ ignoreList: '0', x_google_ignoreList: [0] })
  );
  assert.deepEqual(map.ignoreList, []);
});

// GetOptionalListOfArrayIndexes: an entry that isn't a non-negative integer,
// or a list that isn't an array, is an optional error. Without the error, the
// entry or the list is left out. An index past the end of `sources` matches
// no source.
// https://tc39.es/ecma426/#sec-DecodeSourceMap
test('ignoreList entries that are not the index of a source are left out', () => {
  var map = new SourceMapConsumer(
    basicMap({
      sources: ['a.js', 'b.js', 'c.js'],
      ignoreList: [2, -1, 3, 0.5, '1', null, 2, 0],
    })
  );
  assert.deepEqual(map.ignoreList, [0, 2]);
});

test('an ignoreList that is not an array is left out', () => {
  var map = new SourceMapConsumer(basicMap({ ignoreList: 0 }));
  assert.deepEqual(map.ignoreList, []);
});

// ---------------------------------------------------------------------------
// 2. Values of `file`, `sources`, `sourcesContent` and `names`
//    https://tc39.es/ecma426/#json-sources
//    "Each entry is either a string that is a (potentially relative) URL or
//    null if the source name is not known."
//    https://tc39.es/ecma426/#sec-GetOptionalString
//    https://tc39.es/ecma426/#sec-GetOptionalListOfStrings
//    https://tc39.es/ecma426/#sec-GetOptionalListOfOptionalStrings
//    A value of the wrong type is an optional error. The fallback is null for
//    `file`, a `sources` entry and a `sourcesContent` entry, and "" for a
//    `names` entry. The library reads a `sourcesContent` entry of the wrong
//    type as null. It keeps a `file` of the wrong type as it is, and coerces
//    `sources` and `names` entries with String(); the "consuming names and
//    sources that are numbers" test in test-source-map-consumer.js pins that
//    coercion for numbers.
// ---------------------------------------------------------------------------

test(
  'null entries in `sources` should not be coerced to the string "null"',
  major(
    'null is a valid entry, so `sources` would hold null for valid maps, where callers expect only strings'
  ),
  () => {
    var map = new SourceMapConsumer({
      version: 3,
      sources: ['a.js', null, 'b.js'],
      names: [],
      mappings: '',
    });
    // Spec-conformant behaviour: preserve null. (Today: 'null' string appears.)
    assert.notEqual(map.sources[1], 'null');
  }
);

// Already conformant — left in to guard against regressions.
test('null entries in `sourcesContent` round-trip as null', () => {
  var input = {
    version: 3,
    sources: ['a.js', 'b.js'],
    sourcesContent: ['var a = 1;', null],
    names: [],
    mappings: '',
  };
  var map = new SourceMapConsumer(input);
  assert.equal(map.sourcesContent[1], null);
  assert.notEqual(map.sourcesContent[1], 'null');
});

// Lock in the *current* (broken) behaviour so a fix surfaces as a failing
// assertion in this test, prompting an update to the conformance test above.
test('current behaviour: null in sources is stringified (regression lock-in)', () => {
  var map = new SourceMapConsumer({
    version: 3,
    sources: ['a.js', null, 'b.js'],
    names: [],
    mappings: '',
  });
  assert.equal(
    map.sources[1],
    'null',
    'When this assertion starts failing, the null-source bug has been fixed — ' +
      'remove this regression lock-in and un-todo the spec test above.'
  );
});

test(
  'a `sources` entry that is not a string or null becomes null',
  major(
    'numbers in `sources` are read as strings on purpose; see "consuming names and sources that are numbers" in test-source-map-consumer.js'
  ),
  () => {
    assertThrowsOr(
      () => new SourceMapConsumer(basicMap({ sources: [1] })).sources,
      (sources) => assert.deepEqual(sources, [null])
    );
  }
);

test(
  'a `names` entry that is not a string becomes the empty string',
  major(
    'numbers in `names` are read as strings on purpose; see "consuming names and sources that are numbers" in test-source-map-consumer.js'
  ),
  () => {
    assertThrowsOr(
      () => decode(basicMap({ names: [1], mappings: 'AAAAA' })),
      (mappings) => assert.equal(mappings[0][5], '')
    );
  }
);

test('a `sourcesContent` entry that is not a string or null becomes null', () => {
  assertThrowsOr(
    () =>
      new SourceMapConsumer(basicMap({ sourcesContent: [1] })).sourceContentFor(
        'a.js',
        true
      ),
    (content) => assert.equal(content, null)
  );
});

test(
  'a `file` that is not a string becomes null',
  {
    todo: 'applySourceMap() without a source file would throw for such a map, as the README says it does when there is no `file`',
  },
  () => {
    assertThrowsOr(
      () => new SourceMapConsumer(basicMap({ file: 42 })).file,
      (file) => assert.equal(file, null)
    );
  }
);

// Lock in the current result for a non-string `file`. Reading it as null, as
// the spec does, makes applySourceMap() without a source file throw for such
// maps. Today that call returns, but maps nothing.
test('current behaviour: a `file` that is not a string is kept (regression lock-in)', () => {
  var consumer = new SourceMapConsumer(basicMap({ file: 42 }));
  var message =
    'A non-string file is no longer kept. Reading it as null makes ' +
    'applySourceMap() without a source file throw: say so in the changeset. ' +
    'Then remove this lock-in and the todo above.';
  assert.equal(consumer.file, 42, message);
  assert.doesNotThrow(
    () => new SourceMapGenerator({ file: 'out.js' }).applySourceMap(consumer),
    message
  );
});

// ---------------------------------------------------------------------------
// 3. Base64 VLQ
//    https://tc39.es/ecma426/#sec-VLQSignedValue
//    "If value is 0 and sign is -1, return -2^31."
//    "If value is ≥ 2^31, throw an error."
//    So a VLQ holds values from -2^31 to 2^31 - 1.
// ---------------------------------------------------------------------------

// The spec only defines decoding. An encoder that accepts values outside the
// range above loses them silently: 2^31 is written as "A", which decodes to 0.
test(
  'VLQ encode should throw on values outside [-2^31, 2^31 - 1]',
  major(
    'toJSON() and toString() would throw for mappings they write (wrongly) today'
  ),
  () => {
    var max = Math.pow(2, 31) - 1;
    // Original columns. Each is written as the difference from the previous
    // one, so the second map has a value of -2^31 - 1.
    [[max + 1], [max, max + 2, 0]].forEach((columns) => {
      var generator = new SourceMapGenerator();
      columns.forEach((column, i) => {
        generator.addMapping({
          generated: { line: i + 1, column: 0 },
          original: { line: 1, column: column },
          source: 'a.js',
        });
      });
      assert.throws(() => generator.toJSON(), undefined, columns.join());
      assert.throws(() => generator.toString(), undefined, columns.join());
    });
  }
);

// -2^31 is in range, written as "negative zero" (below), so the limit is on
// the unsigned VLQ value: the magnitude shifted left, plus the sign bit.
test(
  'VLQ decode should throw when the unsigned VLQ value is 2^32 or more',
  major(
    'the spec requires this error, so lookups would throw on maps that work today'
  ),
  () => {
    // 2^32, and 9 continuation digits with a terminator, which encode 2^45.
    ['ggggggE', 'gggggggggB'].forEach((tooBig) => {
      assert.throws(
        () => decode(basicMap({ mappings: tooBig })),
        undefined,
        tooBig
      );
    });
  }
);

test(
  'VLQ "negative zero" (B) decodes to -2^31',
  {
    todo: 'as a source or name index, -2^31 has to be dropped, or lookups would throw',
  },
  () => {
    // A valid map: the original column grows to 2^31 in two steps, and `B`
    // takes it back to 0.
    var mappings = decode(basicMap({ mappings: 'AAA+/////D,CAAC,CAAB' }));
    assert.deepEqual(
      mappings.map((m) => m[4]),
      [Math.pow(2, 31) - 1, Math.pow(2, 31), 0]
    );
  }
);

// Lock in the current result, so that changing it, which changes results for
// maps that decode today, is a deliberate decision.
test('current behaviour: VLQ "B" decodes to 0 (regression lock-in)', () => {
  ['B', 'hA'].forEach((encoded) => {
    // The second line has it in all five fields.
    assert.deepEqual(
      decode(basicMap({ mappings: 'AAAAA;' + encoded.repeat(5) })),
      [
        [1, 0, 'a.js', 1, 0, 'n'],
        [2, 0, 'a.js', 1, 0, 'n'],
      ],
      'When this assertion starts failing, "negative zero" has been changed. ' +
        'Remove this regression lock-in and un-todo the spec test above.'
    );
  });
});

// ---------------------------------------------------------------------------
// 4. Required fields
//    https://tc39.es/ecma426/#sec-DecodeSourceMap
//    "If mappingsField is not a String, throw an error."
//    "If JSONObjectGet(json, "sources") is not a JSON array, throw an error."
//    A `version` other than 3 is an optional error.
// ---------------------------------------------------------------------------

test('a missing `mappings` is rejected', () => {
  var map = basicMap({});
  delete map.mappings;
  assert.throws(() => decode(map));
});

test(
  'a `mappings` that is not a string is rejected',
  major(
    'the spec requires this error, so maps that load today (with no mappings) would throw'
  ),
  () => {
    assert.throws(() => decode(basicMap({ mappings: 42 })));
  }
);

test('a missing `sources` is rejected', () => {
  var map = basicMap({});
  delete map.sources;
  assert.throws(() => decode(map));
});

test('a `sources` that is not an array is rejected', () => {
  assert.throws(() => decode(basicMap({ sources: 'a.js' })));
});

test('a `version` other than 3 is rejected or ignored', () => {
  assertThrowsOr(
    () => decode(basicMap({ version: 2 })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, 'a.js', 1, 0, null]])
  );
});

// ---------------------------------------------------------------------------
// 5. The `mappings` grammar
//    https://tc39.es/ecma426/#sec-mappings-grammar
//    https://tc39.es/ecma426/#sec-DecodeMappings
//    A segment has 1, 4 or 5 fields, and segments are separated by single
//    commas. If `mappings` doesn't match the grammar, that's an optional
//    error and the result is no mappings at all: a consumer may throw or
//    return no mappings, but not the segments it managed to read.
// ---------------------------------------------------------------------------

function assertRejected(map) {
  assertThrowsOr(
    () => decode(map),
    (mappings) => assert.deepEqual(mappings, [])
  );
}

test('segments with 2 or 3 fields are rejected', () => {
  assertRejected(basicMap({ mappings: 'AA' }));
  assertRejected(basicMap({ mappings: 'AAA' }));
});

test('a character outside base64 is rejected', () => {
  assertRejected(basicMap({ mappings: 'AA!A' }));
});

test(
  'a segment with more than 5 fields is rejected',
  major(
    'maps that work today, with the extra fields ignored, would throw or lose every mapping'
  ),
  () => {
    assertRejected(basicMap({ mappings: 'AAAAAA' }));
  }
);

test(
  'an empty segment is rejected',
  major(
    'maps that work today, with empty segments such as a trailing comma skipped, would throw or lose every mapping'
  ),
  () => {
    assertRejected(basicMap({ mappings: 'A,,C' }));
    assertRejected(basicMap({ mappings: 'A,' }));
  }
);

// ---------------------------------------------------------------------------
// 6. Values out of range in a segment
//    https://tc39.es/ecma426/#sec-DecodeMappingsField
//    Each is an optional error. The fallback for a negative generated column
//    is to drop the mapping. For a source index outside `sources`, or a
//    negative original line or column, it's to keep the mapping without an
//    original position. For a name index outside `names`, it's to keep the
//    mapping without a name.
// ---------------------------------------------------------------------------

test('a mapping with a negative generated column is dropped', () => {
  // D is -1.
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'D' })),
    (mappings) => assert.deepEqual(mappings, [])
  );
});

// Leniency beyond the spec: it returns before it decodes the other fields of
// the dropped segment, so they don't change the source, line, column and
// name the next segment is relative to. Here they do, as they always have.
// Skipping them can push a later segment's source or name index out of
// range, and the library throws for those, so maps that load today would
// start throwing.
test('the other fields of a dropped segment still count', () => {
  // -1, source +1, line +1, column +1, name +1; then +2 and all zero.
  assert.deepEqual(
    decode(
      basicMap({
        sources: ['a.js', 'b.js'],
        names: ['n', 'm'],
        mappings: 'DCCCC,EAAAA',
      })
    ),
    [[1, 1, 'b.js', 2, 1, 'm']]
  );
  // The source and name deltas of the second segment undo the first's.
  assert.deepEqual(
    decode(basicMap({ sources: ['a.js', 'b.js'], mappings: 'DCAA,EDAA' })),
    [[1, 1, 'a.js', 1, 0, null]]
  );
  assert.deepEqual(
    decode(basicMap({ names: ['n', 'm'], mappings: 'DAAAC,EAAAD' })),
    [[1, 1, 'a.js', 1, 0, 'n']]
  );
});

test('a section offset does not keep a negative generated column', () => {
  assertThrowsOr(
    () =>
      decode(
        indexMap([
          {
            offset: { line: 0, column: 10 },
            map: basicMap({ mappings: 'D,EAAA' }),
          },
        ])
      ),
    (mappings) => assert.deepEqual(mappings, [[1, 11, 'a.js', 1, 0, null]])
  );
});

test('a mapping with a negative original line has no original position', () => {
  // Original line -1.
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'AADA' })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, null, null, null, null]])
  );
});

test('a mapping with a negative original column has no original position', () => {
  // Original column -1.
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'AAAD' })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, null, null, null, null]])
  );
});

// The spec decodes the name whether or not the mapping keeps its original
// position, and the dropped line and column still count for the next segment.
test('a mapping without its original position keeps its name', () => {
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'AADAA' })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, null, null, null, 'n']])
  );
});

test('a negative original line still counts for the next segment', () => {
  // Line -1, then +1 back to line 0 (1 in this library's API).
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'AADA,CACA' })),
    (mappings) =>
      assert.deepEqual(mappings, [
        [1, 0, null, null, null, null],
        [1, 1, 'a.js', 1, 0, null],
      ])
  );
});

test('a source index outside `sources` drops the original position', () => {
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'ACAA' })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, null, null, null, null]])
  );
});

test('a name index outside `names` drops the name', () => {
  assertThrowsOr(
    () => decode(basicMap({ mappings: 'AAAAC' })),
    (mappings) => assert.deepEqual(mappings, [[1, 0, 'a.js', 1, 0, null]])
  );
});

// ---------------------------------------------------------------------------
// 7. Order of mappings
//    https://tc39.es/ecma426/#sec-sortmappings
//    The mappings are sorted by generated position with a stable sort:
//    several mappings at the same generated position keep their order in
//    `mappings`. That's valid, and GetOriginalPositions returns all of them
//    in that order: https://tc39.es/ecma426/#sec-GetOriginalPositions. An
//    index map appends each section's mappings in section order:
//    https://tc39.es/ecma426/#sec-DecodeIndexSourceMap.
// ---------------------------------------------------------------------------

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

// Each line puts mappings at the same position out of their original order:
// source b.js before a.js, then a later original line before an earlier one.
var tiedMappings = basicMap({
  sources: ['a.js', 'b.js'],
  names: [],
  mappings: encodeSegmentLines([
    // Columns already in order.
    [
      [0, 1, 0, 0],
      [0, 0, 2, 0],
      [0, 0, 0, 0],
    ],
    // Columns out of order.
    [
      [4, 0, 0, 0],
      [2, 1, 0, 0],
      [2, 0, 0, 0],
    ],
  ]),
});

test('mappings at the same generated position keep their order', () => {
  assert.deepEqual(decode(tiedMappings), [
    [1, 0, 'b.js', 1, 0, null],
    [1, 0, 'a.js', 3, 0, null],
    [1, 0, 'a.js', 1, 0, null],
    [2, 2, 'b.js', 1, 0, null],
    [2, 2, 'a.js', 1, 0, null],
    [2, 4, 'a.js', 1, 0, null],
  ]);
});

// Long enough for the sort to merge runs.
test('mappings at the same generated position keep their order on a long line', () => {
  var segments = [];
  var expected = [];
  for (var column = 0; column < 15; column++) {
    segments.unshift([column, 1, column, 0], [column, 0, column, 0]);
    expected.push(
      [1, column, 'b.js', column + 1, 0, null],
      [1, column, 'a.js', column + 1, 0, null]
    );
  }
  var map = basicMap({
    sources: ['a.js', 'b.js'],
    names: [],
    mappings: encodeSegmentLines([segments]),
  });
  assert.deepEqual(decode(map), expected);
});

// originalPositionFor() returns one original position, and the spec doesn't say
// which of the ones GetOriginalPositions returns. The last one is the useful
// one: generators map the end of one piece of code and then the start of the
// next, at the same place. For `.a` in `.x{top:0}.a{color:red}`, where a plugin
// added the `.x` rule, PostCSS writes `<no source>` and then `a.css`.
test('originalPositionFor() returns the last mapping at the position', () => {
  // Sorted by original position, the last mapping would be neither the first
  // nor the last one, so the test needs both the order and the choice.
  var consumer = new SourceMapConsumer(
    basicMap({
      sources: ['a.js', 'b.js'],
      names: [],
      mappings: encodeSegmentLines([
        // Columns already in order.
        [
          [0, 0, 1, 0],
          [0, 1, 0, 0],
          [0, 0, 2, 0],
        ],
        // Columns out of order.
        [
          [4, 0, 0, 0],
          [2, 0, 1, 0],
          [2, 1, 0, 0],
          [2, 0, 2, 0],
        ],
      ]),
    })
  );
  var LUB = SourceMapConsumer.LEAST_UPPER_BOUND;
  [
    { line: 1, column: 0 },
    { line: 1, column: 0, bias: LUB },
    { line: 1, column: 7 },
    { line: 2, column: 2 },
    { line: 2, column: 3 },
    { line: 2, column: 1, bias: LUB },
  ].forEach((needle) => {
    assert.deepEqual(
      consumer.originalPositionFor(needle),
      { source: 'a.js', line: 3, column: 0, name: null },
      JSON.stringify(needle)
    );
  });
});

// The second section starts at the first section's last mapping, which the
// spec allows: only a section that starts before it is an error.
test('an index map keeps the order of its sections and of their mappings', () => {
  var map = indexMap([
    {
      offset: { line: 0, column: 0 },
      map: basicMap({
        names: [],
        mappings: encodeSegmentLines([[[5, 0, 5, 0]]]),
      }),
    },
    {
      offset: { line: 0, column: 5 },
      map: basicMap({
        names: [],
        mappings: encodeSegmentLines([
          [
            [0, 0, 3, 0],
            [0, 0, 1, 0],
          ],
        ]),
      }),
    },
  ]);
  assert.deepEqual(decode(map), [
    [1, 5, 'a.js', 6, 0, null],
    [1, 5, 'a.js', 4, 0, null],
    [1, 5, 'a.js', 2, 0, null],
  ]);
});

// ---------------------------------------------------------------------------
// 8. Resolving sources
//    https://tc39.es/ecma426/#sec-DecodeSourceMapSources
//    `sourceRoot` gets a trailing "/" if it has none and is prepended to each
//    source, and the result is URL-parsed against the source map's URL.
// ---------------------------------------------------------------------------

var MAP_URL = 'https://example.com/js/app.js.map';

test('sources are joined to `sourceRoot` and resolved against the map URL', () => {
  function resolve(sourceRoot, source) {
    return new SourceMapConsumer(
      basicMap({ sourceRoot: sourceRoot, sources: [source] }),
      MAP_URL
    ).sources[0];
  }
  assert.equal(resolve('x', 'a.js'), 'https://example.com/js/x/a.js');
  assert.equal(resolve('x/', 'a.js'), 'https://example.com/js/x/a.js');
  assert.equal(resolve('/root', '../a.js'), 'https://example.com/a.js');
});

// URL parsing keeps "//" inside a path. The library turns it into "/", and so
// does trace-mapping. Keeping it would change `sources` for maps that work
// today, and the names that callers look sources up by.
test('deliberate difference: "//" inside a source path becomes "/"', () => {
  [
    ['a//b.js', 'https://example.com/js/a/b.js'],
    ['http://y.com/a//b.js', 'http://y.com/a/b.js'],
    ['webpack:////home/a.js', 'webpack:///home/a.js'],
  ].forEach(([source, expected]) => {
    assert.deepEqual(
      new SourceMapConsumer(basicMap({ sources: [source] }), MAP_URL).sources,
      [expected]
    );
  });
});

test('a query and a fragment stay in a source', () => {
  [
    ['a.vue?vue&type=script', 'https://example.com/js/a.vue?vue&type=script'],
    ['../a.js?x=1#y', 'https://example.com/a.js?x=1#y'],
    ['webpack:///./src/a.js?1234', 'webpack:///src/a.js?1234'],
  ].forEach(([source, expected]) => {
    var map = basicMap({ sources: [source] });
    assert.deepEqual(new SourceMapConsumer(map, MAP_URL).sources, [expected]);
  });
});

test('URL parsing keeps "//", "." and ".." after a "?"', () => {
  [
    // The client of webpack-dev-server 3.
    [
      'webpack:///(webpack)-dev-server/client?http://localhost:8080',
      'webpack:///(webpack)-dev-server/client?http://localhost:8080',
    ],
    ['a.js?x=/../b', 'https://example.com/js/a.js?x=/../b'],
    ['a.js?x=/./b', 'https://example.com/js/a.js?x=/./b'],
    ['./x/..//a.js?x=//b', 'https://example.com/js/a.js?x=//b'],
    ['a.js?x#//b', 'https://example.com/js/a.js?x#//b'],
  ].forEach(([source, expected]) => {
    var map = basicMap({ sources: [source] });
    assert.deepEqual(new SourceMapConsumer(map, MAP_URL).sources, [expected]);
  });
});

test('the query of the map URL is not part of its path', () => {
  ['?v=1', '?v=a/b', '?u=https://x.com/y/'].forEach((query) => {
    var map = basicMap({ sources: ['a.js', '../b.js'] });
    assert.deepEqual(new SourceMapConsumer(map, MAP_URL + query).sources, [
      'https://example.com/js/a.js',
      'https://example.com/b.js',
    ]);
  });
  // A URL without a path.
  assert.deepEqual(
    new SourceMapConsumer(
      basicMap({ sources: ['a.js'] }),
      'https://example.com?v=a/b'
    ).sources,
    ['https://example.com/a.js']
  );
});

// Not what the spec says, on purpose. In a URL, "#" starts a fragment. But
// many sources and source roots are file paths, and a directory can be called
// "C#". By the spec, the paths below would come out wrong.
test('deliberate difference: a "#" is part of the path', () => {
  assert.deepEqual(
    new SourceMapConsumer(
      basicMap({ sourceRoot: '/home/u/C#/dist/', sources: ['../src/a.js'] })
    ).sources,
    ['/home/u/C#/src/a.js']
  );
  assert.deepEqual(
    new SourceMapConsumer(
      basicMap({ sources: ['../src/a.js'] }),
      'file:///home/u/C#/dist/a.js.map'
    ).sources,
    ['file:///home/u/C#/src/a.js']
  );
});

// ---------------------------------------------------------------------------
// 9. Unrecognized properties
//    https://tc39.es/ecma426/#sec-extensions
//    "Source map consumers shall ignore any additional unrecognized
//    properties, rather than causing the source map to be rejected."
//    A section's `url` (from older drafts of the spec) is one of them when
//    the section also has a `map`.
// ---------------------------------------------------------------------------

test('unknown top-level properties are ignored', () => {
  assert.deepEqual(
    decode(basicMap({ x_custom: 1, debugId: 'id', scopes: 'A' })),
    [[1, 0, 'a.js', 1, 0, null]]
  );
});

test('a section with both `map` and `url` uses `map`', () => {
  var map = indexMap([
    {
      offset: { line: 1, column: 0 },
      url: 'https://example.com/ignored.map',
      map: basicMap({}),
    },
  ]);
  assert.deepEqual(decode(map), [[2, 0, 'a.js', 1, 0, null]]);
});

// Already conformant for arbitrary unknown keys — kept as a regression guard.
test('section with extra unknown properties is accepted', () => {
  var indexed = {
    version: 3,
    sections: [
      {
        offset: { line: 0, column: 0 },
        somethingNew: 'spec says ignore me',
        map: {
          version: 3,
          sources: ['a.js'],
          names: [],
          mappings: '',
        },
      },
    ],
  };
  assert.doesNotThrow(() => new SourceMapConsumer(indexed));
});

// ---------------------------------------------------------------------------
// 10. Index source maps
//     https://tc39.es/ecma426/#sec-DecodeIndexSourceMap
//     `sections` must be an array, and each section needs an `offset` object
//     and a `map` object; anything else throws. A section that isn't an
//     object, an offset that isn't an integer and a section map that fails to
//     decode are optional errors, with fallbacks: skip the section, use 0,
//     skip the section. The column offset only applies to mappings on the
//     section's first line. `file` is read as in a regular source map.
// ---------------------------------------------------------------------------

test('an index map reads `file`', () => {
  var map = indexMap([{ offset: { line: 0, column: 0 }, map: basicMap({}) }]);
  map.file = 'out.js';
  assert.equal(new SourceMapConsumer(map).file, 'out.js');
});

test('an index map `file` that is not a string becomes null', () => {
  var map = indexMap([{ offset: { line: 0, column: 0 }, map: basicMap({}) }]);
  map.file = 42;
  assertThrowsOr(
    () => new SourceMapConsumer(map).file,
    (file) => assert.equal(file, null)
  );
});

test('the section column offset only applies to the first line of the section', () => {
  var map = indexMap([
    {
      offset: { line: 1, column: 4 },
      map: basicMap({ mappings: 'AAAA;AACA' }),
    },
  ]);
  assert.deepEqual(decode(map), [
    [2, 4, 'a.js', 1, 0, null],
    [3, 0, 'a.js', 2, 0, null],
  ]);
});

test('`sections` that is not an array is rejected', () => {
  assert.throws(() => decode({ version: 3, sections: {} }));
});

test('a section without an `offset` is rejected', () => {
  assert.throws(() => decode(indexMap([{ map: basicMap({}) }])));
});

test('a section without a `map` is rejected', () => {
  assert.throws(() =>
    decode(indexMap([{ offset: { line: 0, column: 0 }, url: 'a.js.map' }]))
  );
});

test('a section that is not an object is rejected or skipped', () => {
  assertThrowsOr(
    () =>
      decode(
        indexMap([null, { offset: { line: 1, column: 0 }, map: basicMap({}) }])
      ),
    (mappings) => assert.deepEqual(mappings, [[2, 0, 'a.js', 1, 0, null]])
  );
});

test('a section offset that is not an integer is rejected or read as 0', () => {
  assertThrowsOr(
    () =>
      decode(
        indexMap([{ offset: { line: 'x', column: 0.5 }, map: basicMap({}) }])
      ),
    (mappings) => assert.deepEqual(mappings, [[1, 0, 'a.js', 1, 0, null]])
  );
});

test('a section whose map fails to decode is rejected or skipped', () => {
  var broken = basicMap({});
  delete broken.sources;
  assertThrowsOr(
    () =>
      decode(
        indexMap([
          { offset: { line: 0, column: 0 }, map: broken },
          { offset: { line: 1, column: 0 }, map: basicMap({}) },
        ])
      ),
    (mappings) => assert.deepEqual(mappings, [[2, 0, 'a.js', 1, 0, null]])
  );
});

// ---------------------------------------------------------------------------
// 10. Looking up original positions
//     https://tc39.es/ecma426/#sec-GetOriginalPositions
//     The spec takes the last mapping at or before the position in the whole
//     map, even if that mapping is on an earlier line.
// ---------------------------------------------------------------------------

// The library stays on the line, and so do mozilla/source-map and
// trace-mapping. The README shows nulls for a line past the end of the map.
test('deliberate difference: a lookup does not use a mapping from an earlier line', () => {
  var map = basicMap({ mappings: 'AAAA;;EACA' });
  [map, indexMap([{ offset: { line: 0, column: 0 }, map: map }])].forEach(
    (m) => {
      var consumer = new SourceMapConsumer(m);
      [
        [1, 5, 1],
        [2, 0, null],
        // Before the first mapping of line 3.
        [3, 1, null],
        [3, 2, 2],
        [4, 0, null],
      ].forEach(([line, column, expected]) => {
        assert.equal(
          consumer.originalPositionFor({ line: line, column: column }).line,
          expected,
          line + ':' + column
        );
      });
    }
  );
});
