/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var util = require('./util');
var binarySearch = require('./binary-search');
var ArraySet = require('./array-set').ArraySet;

// Upper bound for a section's `offset.line` in an indexed source map. A flat
// map spends one ';' per generated line, so a tiny indexed map with a huge
// offset.line turns into a huge amount of work and memory once its mappings
// are copied into a SourceMapGenerator (CVE-2026-93749). Ten million lines is
// far beyond any real generated file. Columns are VLQ-encoded as deltas and
// don't amplify, so they only need to be valid integers.
var MAX_SECTION_OFFSET_LINE = 1e7;

// Base 64 digit for each character code, or -1.
var BASE64_DIGITS = new Int8Array(128).fill(-1);
(function () {
  var chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (var i = 0; i < chars.length; i++) BASE64_DIGITS[chars.charCodeAt(i)] = i;
})();

function SourceMapConsumer(aSourceMap, aSourceMapURL) {
  var sourceMap = aSourceMap;
  if (typeof aSourceMap === 'string') {
    sourceMap = util.parseSourceMapInput(aSourceMap);
  }

  return sourceMap.sections != null
    ? new IndexedSourceMapConsumer(sourceMap, aSourceMapURL)
    : new BasicSourceMapConsumer(sourceMap, aSourceMapURL);
}

SourceMapConsumer.fromSourceMap = function (aSourceMap, aSourceMapURL) {
  return BasicSourceMapConsumer.fromSourceMap(aSourceMap, aSourceMapURL);
};

/**
 * The version of the source mapping spec that we are consuming.
 */
SourceMapConsumer.prototype._version = 3;

// `__generatedMappings` and `__originalMappings` are arrays that hold the
// parsed mapping coordinates from the source map's "mappings" attribute. They
// are lazily instantiated, accessed via the `_generatedMappings` and
// `_originalMappings` getters respectively, and we only parse the mappings
// and create these arrays once queried for a source location. We jump through
// these hoops because there can be many thousands of mappings, and parsing
// them is expensive, so we only want to do it if we must.
//
// Each object in the arrays is of the form:
//
//     {
//       generatedLine: The line number in the generated code,
//       generatedColumn: The column number in the generated code,
//       source: The path to the original source file that generated this
//               chunk of code,
//       originalLine: The line number in the original source that
//                     corresponds to this chunk of generated code,
//       originalColumn: The column number in the original source that
//                       corresponds to this chunk of generated code,
//       name: The name of the original symbol which generated this chunk of
//             code.
//     }
//
// All properties except for `generatedLine` and `generatedColumn` can be
// `null`.
//
// `_generatedMappings` is ordered by the generated positions.
//
// `_originalMappings` is ordered by the original positions.

SourceMapConsumer.prototype.__generatedMappings = null;
Object.defineProperty(SourceMapConsumer.prototype, '_generatedMappings', {
  configurable: true,
  enumerable: true,
  get: function () {
    if (!this.__generatedMappings) {
      this._parseMappings(this._mappings, this.sourceRoot);
    }

    return this.__generatedMappings;
  },
});

SourceMapConsumer.prototype.__originalMappings = null;
Object.defineProperty(SourceMapConsumer.prototype, '_originalMappings', {
  configurable: true,
  enumerable: true,
  get: function () {
    if (!this.__originalMappings) {
      // Parses the mappings if needed. IndexedSourceMapConsumer's
      // _parseMappings fills in __originalMappings itself.
      var generatedMappings = this._generatedMappings;
      if (!this.__originalMappings) {
        this.__originalMappings = buildOriginalMappings(generatedMappings);
      }
    }
    return this.__originalMappings;
  },
});

SourceMapConsumer.prototype._charIsMappingSeparator =
  function SourceMapConsumer_charIsMappingSeparator(aStr, index) {
    var c = aStr.charAt(index);
    return c === ';' || c === ',';
  };

/**
 * Parse the mappings in a string in to a data structure which we can easily
 * query (the ordered arrays in the `this.__generatedMappings` and
 * `this.__originalMappings` properties).
 */
SourceMapConsumer.prototype._parseMappings =
  function SourceMapConsumer_parseMappings(aStr, aSourceRoot) {
    throw new Error('Subclasses must implement _parseMappings');
  };

SourceMapConsumer.GENERATED_ORDER = 1;
SourceMapConsumer.ORIGINAL_ORDER = 2;

SourceMapConsumer.GREATEST_LOWER_BOUND = 1;
SourceMapConsumer.LEAST_UPPER_BOUND = 2;

/**
 * Iterate over each mapping between an original source/line/column and a
 * generated line/column in this source map.
 *
 * @param Function aCallback
 *        The function that is called with each mapping.
 * @param Object aContext
 *        Optional. If specified, this object will be the value of `this` every
 *        time that `aCallback` is called.
 * @param aOrder
 *        Either `SourceMapConsumer.GENERATED_ORDER` or
 *        `SourceMapConsumer.ORIGINAL_ORDER`. Specifies whether you want to
 *        iterate over the mappings sorted by the generated file's line/column
 *        order or the original's source/line/column order, respectively. Defaults to
 *        `SourceMapConsumer.GENERATED_ORDER`.
 */
SourceMapConsumer.prototype.eachMapping =
  function SourceMapConsumer_eachMapping(aCallback, aContext, aOrder) {
    var context = aContext || null;
    var order = aOrder || SourceMapConsumer.GENERATED_ORDER;

    var mappings;
    switch (order) {
      case SourceMapConsumer.GENERATED_ORDER:
        mappings = this._generatedMappings;
        break;
      case SourceMapConsumer.ORIGINAL_ORDER:
        mappings = this._originalMappings;
        break;
      default:
        throw new Error('Unknown order of iteration.');
    }

    var sourceRoot = this.sourceRoot;
    var boundCallback = aCallback.bind(context);
    var names = this._names;
    var sources = this._sources;
    var sourceMapURL = this._sourceMapURL;
    // The source URLs BasicSourceMapConsumer computed up front, unless
    // sourceRoot has changed since. IndexedSourceMapConsumer has none.
    var absoluteSources =
      Array.isArray(this._absoluteSources) &&
      this.sourceRoot === this._absoluteSourcesRoot
        ? this._absoluteSources
        : null;

    for (var i = 0, n = mappings.length; i < n; i++) {
      var mapping = mappings[i];
      var source;
      if (
        absoluteSources !== null &&
        mapping.source !== null &&
        mapping.source >= 0 &&
        mapping.source < absoluteSources.length
      ) {
        source = absoluteSources[mapping.source];
      } else {
        source = mapping.source === null ? null : sources.at(mapping.source);
        if (source !== null) {
          source = util.computeSourceURL(sourceRoot, source, sourceMapURL);
        }
      }
      boundCallback({
        source: source,
        generatedLine: mapping.generatedLine,
        generatedColumn: mapping.generatedColumn,
        originalLine: mapping.originalLine,
        originalColumn: mapping.originalColumn,
        name: mapping.name === null ? null : names.at(mapping.name),
      });
    }
  };

/**
 * Returns all generated line and column information for the original source,
 * line, and column provided. If no column is provided, returns all mappings
 * corresponding to a either the line we are searching for or the next
 * closest line that has any mappings. Otherwise, returns all mappings
 * corresponding to the given line and either the column we are searching for
 * or the next closest column that has any offsets.
 *
 * The only argument is an object with the following properties:
 *
 *   - source: The filename of the original source.
 *   - line: The line number in the original source.  The line number is 1-based.
 *   - column: Optional. the column number in the original source.
 *    The column number is 0-based.
 *
 * and an array of objects is returned, each with the following properties:
 *
 *   - line: The line number in the generated source, or null.  The
 *    line number is 1-based.
 *   - column: The column number in the generated source, or null.
 *    The column number is 0-based.
 */
SourceMapConsumer.prototype.allGeneratedPositionsFor =
  function SourceMapConsumer_allGeneratedPositionsFor(aArgs) {
    // util.getArg(), inlined here and below, in the same order.
    if (!('line' in aArgs)) {
      throw new Error('"line" is a required argument.');
    }
    var line = aArgs.line;
    if (!('source' in aArgs)) {
      throw new Error('"source" is a required argument.');
    }
    var needleSource = aArgs.source;

    // When there is no exact match, BasicSourceMapConsumer.prototype._findMapping
    // returns the index of the closest mapping less than the needle. By
    // setting needle.originalColumn to 0, we thus find the last mapping for
    // the given line, provided such a mapping exists.
    var needle = {
      source: needleSource,
      originalLine: line,
      originalColumn: 'column' in aArgs ? aArgs.column : 0,
    };

    needle.source = this._findSourceIndex(needle.source);
    if (needle.source < 0) {
      return [];
    }

    var mappings = [];

    // this._findMapping(needle, this._originalMappings, …,
    // util.compareByOriginalPositions, LEAST_UPPER_BOUND), inlined like the
    // search in generatedPositionFor(), with the same checks and errors.
    var originalMappings = this._originalMappings;
    var source = needle.source;
    var needleLine = needle.originalLine;
    var needleColumn = needle.originalColumn;
    if (needleLine <= 0) {
      throw new TypeError(
        'Line must be greater than or equal to 1, got ' + needleLine
      );
    }
    if (needleColumn < 0) {
      throw new TypeError(
        'Column must be greater than or equal to 0, got ' + needleColumn
      );
    }
    var index = -1;
    var length = originalMappings.length;
    if (length > 0) {
      var low = -1;
      var high = length;
      var mid, mapping, cmp;
      if (
        this._lookupCacheable &&
        typeof needleLine === 'number' &&
        (needleLine | 0) === needleLine
      ) {
        // The per-line index generatedPositionFor() builds; reverse lookups
        // of both kinds count towards building it.
        var bySource = this._originalLineStarts;
        if (bySource === null && ++this._reverseLookups >= 16) {
          bySource = this._originalLineStarts =
            buildOriginalLineStarts(originalMappings);
        }
        var starts =
          bySource === null || bySource === false
            ? undefined
            : bySource[source];
        if (starts !== undefined && needleLine < starts.length - 1) {
          low = starts[needleLine] - 1;
          high = starts[needleLine + 1];
        }
      }
      if (high - low <= 1) {
        // No mapping on the needle's line: the first one after it.
        index = high < length ? high : -1;
      } else {
        while (true) {
          mid = Math.floor((high - low) / 2) + low;
          mapping = originalMappings[mid];
          // strcmp(source, mapping.source)
          if (source === mapping.source) {
            cmp = 0;
          } else if (source === null) {
            cmp = 1;
          } else if (mapping.source === null) {
            cmp = -1;
          } else if (source > mapping.source) {
            cmp = 1;
          } else {
            cmp = -1;
          }
          if (cmp === 0) {
            cmp = needleLine - mapping.originalLine;
            if (cmp === 0) cmp = needleColumn - mapping.originalColumn;
          }
          if (cmp === 0) {
            index = mid;
            break;
          }
          if (cmp > 0) {
            if (high - mid > 1) {
              low = mid;
              continue;
            }
            index = high < length ? high : -1;
            break;
          }
          if (mid - low > 1) {
            high = mid;
            continue;
          }
          index = mid;
          break;
        }
      }
      // Of several mappings at the same original position, the first.
      while (index > 0) {
        var previous = originalMappings[index - 1];
        mapping = originalMappings[index];
        if (
          mapping.source !== previous.source ||
          mapping.originalLine - previous.originalLine !== 0 ||
          mapping.originalColumn - previous.originalColumn !== 0
        )
          break;
        --index;
      }
    }
    if (index >= 0) {
      var mapping = this._originalMappings[index];

      if (aArgs.column === undefined) {
        var originalLine = mapping.originalLine;

        // Iterate until either we run out of mappings, or we run into
        // a mapping for a different source or line than the one we found.
        // Since mappings are sorted, this is guaranteed to find all mappings
        // for the line we found. The source check also stops the search from
        // continuing into the next source's mappings when this source has
        // none at or after the requested line.
        while (
          mapping &&
          mapping.source === needle.source &&
          mapping.originalLine === originalLine
        ) {
          mappings.push({
            line: mapping.generatedLine,
            column: mapping.generatedColumn,
            lastColumn:
              'lastGeneratedColumn' in mapping
                ? mapping.lastGeneratedColumn
                : null,
          });

          mapping = this._originalMappings[++index];
        }
      } else {
        var originalColumn = mapping.originalColumn;

        // Iterate until either we run out of mappings, or we run into
        // a mapping for a different source or line than the one we were
        // searching for. Since mappings are sorted, this is guaranteed to find
        // all mappings for the line we are searching for.
        while (
          mapping &&
          mapping.source === needle.source &&
          mapping.originalLine === line &&
          mapping.originalColumn == originalColumn
        ) {
          mappings.push({
            line: mapping.generatedLine,
            column: mapping.generatedColumn,
            lastColumn:
              'lastGeneratedColumn' in mapping
                ? mapping.lastGeneratedColumn
                : null,
          });

          mapping = this._originalMappings[++index];
        }
      }
    }

    return mappings;
  };

exports.SourceMapConsumer = SourceMapConsumer;

/**
 * A BasicSourceMapConsumer instance represents a parsed source map which we can
 * query for information about the original file positions by giving it a file
 * position in the generated source.
 *
 * The first parameter is the raw source map (either as a JSON string, or
 * already parsed to an object). According to the spec, source maps have the
 * following attributes:
 *
 *   - version: Which version of the source map spec this map is following.
 *   - sources: An array of URLs to the original source files.
 *   - names: An array of identifiers which can be referrenced by individual mappings.
 *   - sourceRoot: Optional. The URL root from which all sources are relative.
 *   - sourcesContent: Optional. An array of contents of the original source files.
 *   - mappings: A string of base64 VLQs which contain the actual mappings.
 *   - file: Optional. The generated file this source map is associated with.
 *   - ignoreList: Optional. Indices of the sources that are third-party code,
 *       which debuggers can skip. If it's missing, the deprecated
 *       x_google_ignoreList is read instead.
 *
 * Here is an example source map, taken from the source map spec[0]:
 *
 *     {
 *       version : 3,
 *       file: "out.js",
 *       sourceRoot : "",
 *       sources: ["foo.js", "bar.js"],
 *       names: ["src", "maps", "are", "fun"],
 *       mappings: "AA,AB;;ABCDE;"
 *     }
 *
 * The second parameter, if given, is a string whose value is the URL
 * at which the source map was found.  This URL is used to compute the
 * sources array.
 *
 * [0]: https://docs.google.com/document/d/1U1RGAehQwRypUTovF1KRlpiOFze0b-_2gc6fAH0KY0k/edit?pli=1#
 */
function BasicSourceMapConsumer(aSourceMap, aSourceMapURL) {
  var sourceMap = aSourceMap;
  if (typeof aSourceMap === 'string') {
    sourceMap = util.parseSourceMapInput(aSourceMap);
  }

  var version = util.getArg(sourceMap, 'version');
  var sources = util.getArg(sourceMap, 'sources');
  // Sass 3.3 leaves out the 'names' array, so we deviate from the spec (which
  // requires the array) to play nice here.
  var names = util.getArg(sourceMap, 'names', []);
  var sourceRoot = util.getArg(sourceMap, 'sourceRoot', null);
  var sourcesContent = util.getArg(sourceMap, 'sourcesContent', null);
  var mappings = util.getArg(sourceMap, 'mappings');
  var file = util.getArg(sourceMap, 'file', null);
  // ECMA-426 reads a `file` that isn't a string as null:
  // https://tc39.es/ecma426/#sec-DecodeSourceMap
  if (typeof file !== 'string') {
    file = null;
  }

  // Once again, Sass deviates from the spec and supplies the version as a
  // string rather than a number, so we use loose equality checking here.
  if (version != this._version) {
    throw new Error('Unsupported version: ' + version);
  }

  if (sourceRoot) {
    sourceRoot = util.normalize(sourceRoot);
  }

  sources = sources
    .map(String)
    // Some source maps produce relative source paths like "./foo.js" instead of
    // "foo.js".  Normalize these first so that future comparisons will succeed.
    // See bugzil.la/1090768.
    .map(util.normalize)
    // Always ensure that absolute sources are internally stored relative to
    // the source root, if the source root is absolute. Not doing this would
    // be particularly problematic when the source root is a prefix of the
    // source (valid, but why??). See github issue #199 and bugzil.la/1188982.
    .map(function (source) {
      return sourceRoot &&
        util.isAbsolute(sourceRoot) &&
        util.isAbsolute(source)
        ? util.relative(sourceRoot, source)
        : source;
    });

  // Pass `true` below to allow duplicate names and sources. While source maps
  // are intended to be compressed and deduplicated, the TypeScript compiler
  // sometimes generates source maps with duplicates in them. See Github issue
  // #72 and bugzil.la/889492.
  this._names = ArraySet.fromArray(names.map(String), true);
  this._sources = ArraySet.fromArray(sources, true);

  this._absoluteSources = this._sources.toArray().map(function (s) {
    return util.computeSourceURL(sourceRoot, s, aSourceMapURL);
  });
  // The sourceRoot _absoluteSources was computed with. sourceRoot can be
  // reassigned, and the lookups then compute the URLs again.
  this._absoluteSourcesRoot = sourceRoot;

  this.sourceRoot = sourceRoot;
  this.sourcesContent = readSourcesContent(sourcesContent);
  this._mappings = mappings;
  this._sourceMapURL = aSourceMapURL;
  this.file = file;
  this.ignoreList = readIgnoreList(sourceMap, sources.length);
}

BasicSourceMapConsumer.prototype = Object.create(SourceMapConsumer.prototype);
BasicSourceMapConsumer.prototype.consumer = SourceMapConsumer;

// Source indices _findSourceIndex() found, by source string, and the
// sourceRoot they were found with. Misses and non-strings aren't cached.
BasicSourceMapConsumer.prototype._sourceIndexCache = null;
BasicSourceMapConsumer.prototype._sourceIndexCacheRoot = null;

// The index of the mapping the last GREATEST_LOWER_BOUND originalPositionFor()
// found on the needle's line, so that a lookup further along that line can
// start from it. Only used for mappings parsed from a mappings string
// (_lookupCacheable): those are integers in sorted order, which the shortcut
// relies on to find the same mapping as a search of the whole array.
BasicSourceMapConsumer.prototype._lastFoundIndex = -1;
BasicSourceMapConsumer.prototype._lookupCacheable = false;

// For originalPositionFor(), built on first use from mappings parsed from a
// mappings string: an Int32Array where lineStarts[line] is the index of the
// first mapping whose generatedLine is at least line, so the mappings on a
// line are lineStarts[line] up to lineStarts[line + 1]. false when it isn't
// worth having (see buildLineStarts).
BasicSourceMapConsumer.prototype._lineStarts = null;

// For generatedPositionFor(), built on its 16th call from mappings parsed from
// a mappings string: per source index, an Int32Array where starts[line] is the
// index in __originalMappings of the source's first mapping whose
// originalLine is at least line, and the last entry is the end of the
// source's mappings. false when the arrays would be too big. Building it costs
// about as much as a few thousand lookups save, so a caller that makes only a
// few reverse lookups doesn't pay for it.
BasicSourceMapConsumer.prototype._originalLineStarts = null;
BasicSourceMapConsumer.prototype._reverseLookups = 0;

// Returns the _originalLineStarts arrays for original-order mappings with
// integer sources and lines, or false when they aren't worth having:
// - when they would describe far more lines than there are mappings (a few
//   mappings on original line one million);
// - when a few lines hold most of the mappings: searching one line then saves
//   almost nothing, which doesn't pay for the extra work per lookup.
function buildOriginalLineStarts(mappings) {
  var length = mappings.length;
  // The end of each source's run of mappings.
  var ends = [];
  var total = 0;
  // The sum of (mappings on a source's line)^2 over the lines.
  var squares = 0;
  var run = 0;
  for (var i = 0; i < length; i++) {
    run++;
    var next = mappings[i + 1];
    if (
      i + 1 === length ||
      next.source !== mappings[i].source ||
      next.originalLine !== mappings[i].originalLine
    ) {
      squares += run * run;
      run = 0;
    }
    if (i + 1 === length || next.source !== mappings[i].source) {
      ends.push(i + 1);
      total += mappings[i].originalLine + 2;
    }
  }
  // A lookup at a random mapping searches a window of squares / length
  // mappings on average; keep the index only if that's at most a quarter.
  if (!(total <= 4 * length + 1024) || squares > (length * length) / 4) {
    return false;
  }
  var bySource = [];
  var start = 0;
  for (var e = 0; e < ends.length; e++) {
    var end = ends[e];
    var starts = new Int32Array(mappings[end - 1].originalLine + 2);
    var line = 0;
    for (var k = start; k < end; k++) {
      var originalLine = mappings[k].originalLine;
      while (line <= originalLine) {
        starts[line++] = k;
      }
    }
    while (line < starts.length) {
      starts[line++] = end;
    }
    bySource[mappings[start].source] = starts;
    start = end;
  }
  return bySource;
}

// Returns the lineStarts array for sorted mappings with integer generated
// lines, or false when it isn't worth having:
// - when the last line is far past the number of mappings: the array would
//   mostly describe empty lines, and a few mappings after millions of empty
//   lines would make it a memory risk;
// - when a few lines hold most of the mappings (a minified one-line file):
//   searching one line instead of the whole array then saves less than about
//   two steps, which doesn't pay for the extra work per lookup.
// Each line's end is found by galloping and binary search rather than by
// reading every mapping, so a file with a few long lines costs a few dozen
// reads here.
function buildLineStarts(mappings) {
  var length = mappings.length;
  var lastLine = mappings[length - 1].generatedLine;
  if (!(lastLine <= 4 * length + 1024)) {
    return false;
  }
  // A lookup on a random mapping searches a line of squares / length
  // mappings on average. Keep the index only if that's at most a quarter.
  var limit = (length * length) / 4;
  var squares = 0; // the sum of (mappings on a line)^2 over the lines
  var lineStarts = new Int32Array(lastLine + 2);
  var line = 0;
  var start = 0; // where the current line's mappings start
  while (start < length) {
    var generatedLine = mappings[start].generatedLine;
    while (line <= generatedLine) {
      lineStarts[line++] = start;
    }
    // The line ends after low and at or before high.
    var low = start;
    var high = start + 1;
    for (var step = 1; high < length; step *= 2) {
      if (mappings[high].generatedLine !== generatedLine) break;
      low = high;
      high = start + step * 2;
    }
    if (high > length) high = length;
    while (high - low > 1) {
      var mid = (low + high) >>> 1;
      if (mappings[mid].generatedLine === generatedLine) {
        low = mid;
      } else {
        high = mid;
      }
    }
    squares += (high - start) * (high - start);
    if (squares > limit) {
      return false;
    }
    start = high;
  }
  while (line < lineStarts.length) {
    lineStarts[line++] = length;
  }
  return lineStarts;
}

// Remembers that _findSourceIndex(aSource) is aIndex, and returns aIndex.
function cacheSourceIndex(aConsumer, aSource, aIndex) {
  if (typeof aSource === 'string') {
    if (
      aConsumer._sourceIndexCache === null ||
      aConsumer._sourceIndexCacheRoot !== aConsumer.sourceRoot
    ) {
      aConsumer._sourceIndexCache = new Map();
      aConsumer._sourceIndexCacheRoot = aConsumer.sourceRoot;
    }
    if (aConsumer._sourceIndexCache.size < 4096) {
      aConsumer._sourceIndexCache.set(aSource, aIndex);
    }
  }
  return aIndex;
}

/**
 * Utility function to find the index of a source.  Returns -1 if not
 * found.
 */
BasicSourceMapConsumer.prototype._findSourceIndex = function (aSource) {
  if (
    typeof aSource === 'string' &&
    this._sourceIndexCache !== null &&
    this._sourceIndexCacheRoot === this.sourceRoot
  ) {
    var cached = this._sourceIndexCache.get(aSource);
    if (cached !== undefined) {
      return cached;
    }
  }

  var relativeSource = aSource;
  if (this.sourceRoot != null) {
    relativeSource = util.relative(this.sourceRoot, relativeSource);
  }

  if (this._sources.has(relativeSource)) {
    return cacheSourceIndex(
      this,
      aSource,
      this._sources.indexOf(relativeSource)
    );
  }

  // Maybe aSource is an absolute URL as returned by |sources|.  In
  // this case we can't simply undo the transform.
  var i;
  for (i = 0; i < this._absoluteSources.length; ++i) {
    if (this._absoluteSources[i] == aSource) {
      return cacheSourceIndex(this, aSource, i);
    }
  }

  return -1;
};

/**
 * Create a BasicSourceMapConsumer from a SourceMapGenerator.
 *
 * @param SourceMapGenerator aSourceMap
 *        The source map that will be consumed.
 * @param String aSourceMapURL
 *        The URL at which the source map can be found (optional)
 * @returns BasicSourceMapConsumer
 */
BasicSourceMapConsumer.fromSourceMap = function SourceMapConsumer_fromSourceMap(
  aSourceMap,
  aSourceMapURL
) {
  var smc = Object.create(BasicSourceMapConsumer.prototype);

  var names = (smc._names = ArraySet.fromArray(
    aSourceMap._names.toArray(),
    true
  ));
  var sources = (smc._sources = ArraySet.fromArray(
    aSourceMap._sources.toArray(),
    true
  ));
  smc.sourceRoot = aSourceMap._sourceRoot;
  smc.sourcesContent = readSourcesContent(
    aSourceMap._generateSourcesContent(smc._sources.toArray(), smc.sourceRoot)
  );
  smc.file = aSourceMap._file;
  // A generator from a version of source-map-js before ignoreList has no
  // _generateIgnoreList.
  smc.ignoreList =
    typeof aSourceMap._generateIgnoreList === 'function'
      ? aSourceMap._generateIgnoreList(smc._sources.toArray())
      : [];
  smc._sourceMapURL = aSourceMapURL;
  smc._absoluteSources = smc._sources.toArray().map(function (s) {
    return util.computeSourceURL(smc.sourceRoot, s, aSourceMapURL);
  });
  smc._absoluteSourcesRoot = smc.sourceRoot;

  // Because we are modifying the entries (by converting string sources and
  // names to indices into the sources and names ArraySets), we have to make
  // a copy of the entry or else bad things happen. Shared mutable state
  // strikes again! See github issue #191.

  var generatedMappings = aSourceMap._mappings.toArray().slice();
  var destGeneratedMappings = (smc.__generatedMappings = []);
  var destOriginalMappings = (smc.__originalMappings = []);

  for (var i = 0, length = generatedMappings.length; i < length; i++) {
    var srcMapping = generatedMappings[i];
    var destMapping = new Mapping();
    destMapping.generatedLine = srcMapping.generatedLine;
    destMapping.generatedColumn = srcMapping.generatedColumn;

    if (srcMapping.source) {
      destMapping.source = sources.indexOf(srcMapping.source);
      destMapping.originalLine = srcMapping.originalLine;
      destMapping.originalColumn = srcMapping.originalColumn;

      if (srcMapping.name) {
        destMapping.name = names.indexOf(srcMapping.name);
      }

      destOriginalMappings.push(destMapping);
    }

    destGeneratedMappings.push(destMapping);
  }

  util.stableSort(smc.__originalMappings, util.compareByOriginalPositions);

  return smc;
};

/**
 * The version of the source mapping spec that we are consuming.
 */
BasicSourceMapConsumer.prototype._version = 3;

/**
 * The list of original sources.
 */
Object.defineProperty(BasicSourceMapConsumer.prototype, 'sources', {
  get: function () {
    return this._absoluteSources.slice();
  },
});

/**
 * `sourcesContent` with each entry that isn't a string or null read as null,
 * as ECMA-426 does:
 * https://tc39.es/ecma426/#sec-GetOptionalListOfOptionalStrings
 * Copies the array only when it has such an entry, so that the consumer of a
 * valid map keeps the caller's array. Leaves undefined entries as they are.
 * Calls none of the array's methods: the caller may pass any array.
 */
function readSourcesContent(aSourcesContent) {
  if (!Array.isArray(aSourcesContent)) {
    return aSourcesContent;
  }
  var copy = null;
  for (var i = 0; i < aSourcesContent.length; i++) {
    var content = aSourcesContent[i];
    if (content != null && typeof content !== 'string') {
      if (copy === null) {
        // A plain copy: Array#slice() would use the array's constructor.
        copy = new Array(aSourcesContent.length);
        for (var j = 0; j < aSourcesContent.length; j++) {
          if (j in aSourcesContent) {
            copy[j] = aSourcesContent[j];
          }
        }
      }
      copy[i] = null;
    }
  }
  return copy === null ? aSourcesContent : copy;
}

/**
 * Reads `ignoreList`, or `x_google_ignoreList` when there's no `ignoreList`,
 * as sorted indices into `sources`. Entries that aren't the index of a source
 * are left out, and so is a list that isn't an array: the spec makes them
 * optional errors (https://tc39.es/ecma426/#sec-DecodeSourceMapSources).
 */
function readIgnoreList(aSourceMap, aSourceCount) {
  var list = aSourceMap.ignoreList;
  if (list == null) {
    list = aSourceMap.x_google_ignoreList;
  }
  if (!Array.isArray(list)) {
    return [];
  }
  var indices = list
    .filter(function (index) {
      return isValidOffset(index) && index < aSourceCount;
    })
    .sort(function (a, b) {
      return a - b;
    });
  return indices.filter(function (index, i) {
    return i === 0 || index !== indices[i - 1];
  });
}

/**
 * Provide the JIT with a nice shape / hidden class.
 */
function Mapping() {
  this.generatedLine = 0;
  this.generatedColumn = 0;
  this.source = null;
  this.originalLine = null;
  this.originalColumn = null;
  this.name = null;
}

/**
 * Parse the mappings in a string in to a data structure which we can easily
 * query (the ordered arrays in the `this.__generatedMappings` and
 * `this.__originalMappings` properties).
 */

function compareGeneratedColumns(mappingA, mappingB) {
  return mappingA.generatedColumn - mappingB.generatedColumn;
}
BasicSourceMapConsumer.prototype._parseMappings =
  function SourceMapConsumer_parseMappings(aStr, aSourceRoot) {
    var generatedLine = 1;
    var previousGeneratedColumn = 0;
    var previousOriginalLine = 0;
    var previousOriginalColumn = 0;
    var previousSource = 0;
    var previousName = 0;
    var length = aStr.length;
    var index = 0;
    var generatedMappings = [];
    // Source indices from 0 up to sourceCount address a source (duplicate
    // sources included). Parsing used to bucket every mapping by source here,
    // growing an array of buckets up to each index, and a huge index made that
    // throw RangeError: Invalid array length at that mapping. The buckets are
    // now built on the first reverse lookup, so for an index past the sources
    // this grows a stand-in array the same way, to throw at the same point.
    var sourceCount = this._absoluteSources.length;
    var padding = null;
    var mapping, value, ch, digit, continuation, result, shift;
    // The values of the current segment: only the first five are used.
    var segment = [0, 0, 0, 0, 0];
    var segmentLength = 0;

    let subarrayStart = 0;
    // Whether the columns pushed for the current line never decrease, so that
    // the line is already in order and needs no sort. Mappings at the same
    // column keep their order: https://tc39.es/ecma426/#sec-sortmappings
    var lineSorted = true;
    var lastColumn = -1; // generatedColumn of the last mapping pushed on this line
    // The loop used to read the string with charAt(). Call it once so that a
    // mappings value that isn't a string (an array, a Buffer) still throws
    // "aStr.charAt is not a function".
    if (typeof aStr !== 'string' && index < length) {
      aStr.charAt(index);
    }
    while (index < length) {
      ch = aStr.charCodeAt(index);
      if (ch === 59 /* ';' */) {
        generatedLine++;
        index++;
        previousGeneratedColumn = 0;

        if (!lineSorted) {
          util.stableSort(
            generatedMappings,
            compareGeneratedColumns,
            subarrayStart
          );
        }
        subarrayStart = generatedMappings.length;
        lineSorted = true;
        lastColumn = -1;
      } else if (ch === 44 /* ',' */) {
        index++;
      } else {
        mapping = new Mapping();
        mapping.generatedLine = generatedLine;

        // Decode every value up to the next ',' or ';'. Each is a base 64 VLQ:
        // see writeVLQ() in source-map-generator.js. From 2^30 on, `result`
        // has bit 31 set, which makes it negative, and `>>>` reads it as
        // unsigned.
        segmentLength = 0;
        do {
          result = 0;
          shift = 0;
          do {
            if (index >= length) {
              throw new Error('Expected more digits in base 64 VLQ value.');
            }
            ch = aStr.charCodeAt(index++);
            digit = ch < 128 ? BASE64_DIGITS[ch] : -1;
            if (digit === -1) {
              throw new Error(
                'Invalid base64 digit: ' + aStr.charAt(index - 1)
              );
            }
            continuation = digit & 32;
            result = result + ((digit & 31) << shift);
            shift += 5;
          } while (continuation !== 0);
          value = result >>> 1;
          if ((result & 1) === 1) value = -value;
          if (segmentLength < 5) segment[segmentLength] = value;
          segmentLength++;
          if (index >= length) break;
          ch = aStr.charCodeAt(index);
        } while (ch !== 44 && ch !== 59);

        if (segmentLength === 2) {
          throw new Error('Found a source, but no line and column');
        }
        if (segmentLength === 3) {
          throw new Error('Found a source and line, but no column');
        }

        // Generated column.
        mapping.generatedColumn = previousGeneratedColumn + segment[0];
        previousGeneratedColumn = mapping.generatedColumn;

        if (segmentLength > 1) {
          // Original source.
          mapping.source = previousSource + segment[1];
          previousSource += segment[1];

          // Original line.
          mapping.originalLine = previousOriginalLine + segment[2];
          previousOriginalLine = mapping.originalLine;
          // Lines are stored 0-based
          mapping.originalLine += 1;

          // Original column.
          mapping.originalColumn = previousOriginalColumn + segment[3];
          previousOriginalColumn = mapping.originalColumn;

          // ECMA-426 keeps a mapping with a negative original line or column
          // without its original position, and still decodes its name:
          // https://tc39.es/ecma426/#sec-DecodeMappingsField
          if (previousOriginalLine < 0 || previousOriginalColumn < 0) {
            mapping.source = null;
            mapping.originalLine = null;
            mapping.originalColumn = null;
          }

          if (segmentLength > 4) {
            // Original name.
            mapping.name = previousName + segment[4];
            previousName += segment[4];
          }
        }

        // ECMA-426 drops a mapping with a negative generated column:
        // https://tc39.es/ecma426/#sec-DecodeMappingsField. The spec also
        // skips the rest of the segment, so that its source, line, column and
        // name don't count for the next segment. Here they still count, as
        // they always have: skipping them can push a later segment's source
        // or name index out of range, and maps that load today would throw.
        if (mapping.generatedColumn < 0) {
          continue;
        }

        if (mapping.generatedColumn < lastColumn) lineSorted = false;
        lastColumn = mapping.generatedColumn;
        generatedMappings.push(mapping);
        if (
          typeof mapping.originalLine === 'number' &&
          (mapping.source < 0 || mapping.source >= sourceCount)
        ) {
          if (mapping.source < 0) {
            // A negative source index has always failed here, with this error.
            buildOriginalMappings([mapping]);
          } else {
            if (padding === null) padding = [];
            while (padding.length <= mapping.source) padding.push(null);
          }
        }
      }
    }

    if (!lineSorted) {
      util.stableSort(
        generatedMappings,
        compareGeneratedColumns,
        subarrayStart
      );
    }
    this.__generatedMappings = generatedMappings;
    this.__originalMappings = null;
    this._lookupCacheable = true;
    this._lastFoundIndex = -1;
    this._lineStarts = null;
    this._originalLineStarts = null;
    this._reverseLookups = 0;
  };

/**
 * The mappings that have an original position, ordered by original position:
 * the contents of `__originalMappings`. Built from the generated mappings
 * the first time something needs it, not when the mappings are parsed.
 */
function buildOriginalMappings(generatedMappings) {
  var originalMappings = [];
  for (var j = 0; j < generatedMappings.length; j++) {
    var mapping = generatedMappings[j];
    if (typeof mapping.originalLine === 'number') {
      let currentSource = mapping.source;
      while (originalMappings.length <= currentSource) {
        originalMappings.push(null);
      }
      if (originalMappings[currentSource] === null) {
        originalMappings[currentSource] = [];
      }
      originalMappings[currentSource].push(mapping);
    }
  }

  // Sources without mappings have a null bucket. Leave those out, or the
  // nulls end up in __originalMappings.
  var sourceBuckets = [];
  for (var i = 0; i < originalMappings.length; i++) {
    if (originalMappings[i] != null) {
      util.stableSort(
        originalMappings[i],
        util.compareByOriginalPositionsNoSource
      );
      sourceBuckets.push(originalMappings[i]);
    }
  }

  // Spreading every bucket into a single concat call overflows the stack
  // once a few hundred thousand sources have mappings, so concat at most
  // 4096 buckets at a time. Most maps have fewer, and need a single call.
  var sortedOriginalMappings = [];
  for (var b = 0; b < sourceBuckets.length; b += 4096) {
    sortedOriginalMappings = sortedOriginalMappings.concat(
      ...sourceBuckets.slice(b, b + 4096)
    );
  }
  return sortedOriginalMappings;
}

/**
 * Find the mapping that best matches the hypothetical "needle" mapping that
 * we are searching for in the given "haystack" of mappings.
 */
BasicSourceMapConsumer.prototype._findMapping =
  function SourceMapConsumer_findMapping(
    aNeedle,
    aMappings,
    aLineName,
    aColumnName,
    aComparator,
    aBias
  ) {
    // To return the position we are searching for, we must first find the
    // mapping for the given position and then return the opposite position it
    // points to. Because the mappings are sorted, we can use binary search to
    // find the best mapping.

    if (aNeedle[aLineName] <= 0) {
      throw new TypeError(
        'Line must be greater than or equal to 1, got ' + aNeedle[aLineName]
      );
    }
    if (aNeedle[aColumnName] < 0) {
      throw new TypeError(
        'Column must be greater than or equal to 0, got ' + aNeedle[aColumnName]
      );
    }

    return binarySearch.search(aNeedle, aMappings, aComparator, aBias);
  };

/**
 * Compute the last column for each generated mapping. The last column is
 * inclusive.
 */
BasicSourceMapConsumer.prototype.computeColumnSpans =
  function SourceMapConsumer_computeColumnSpans() {
    var mappings = this._generatedMappings;
    var sourceCount = this._sources.toArray().length;
    var end;
    for (var start = 0; start < mappings.length; start = end) {
      // Find the end of the mappings at the same position. All but the one
      // that originalPositionFor() returns are empty: they end before they
      // start.
      var mapping = mappings[start];
      end = start;
      do {
        mappings[end].lastGeneratedColumn = mapping.generatedColumn - 1;
        end++;
      } while (
        end < mappings.length &&
        mappings[end].generatedLine === mapping.generatedLine &&
        mappings[end].generatedColumn === mapping.generatedColumn
      );

      mapping = mappings[end - 1];
      if (mapping.source === null || mapping.source >= sourceCount) {
        mapping = lastTiedWithSource(mappings, end - 1, sourceCount);
      }

      // Mappings do not contain a field for the last generated column. We
      // can come up with an optimistic estimate, however, by assuming that
      // mappings are contiguous (i.e. given two consecutive mappings, the
      // first mapping ends where the second one starts). The last mapping for
      // each line spans the entire line.
      mapping.lastGeneratedColumn =
        end < mappings.length &&
        mappings[end].generatedLine === mapping.generatedLine
          ? mappings[end].generatedColumn - 1
          : Infinity;
    }
  };

/**
 * Of the mappings at the same generated position as the one at aIndex, which
 * is the last of them, returns the last one that has an original position, or
 * the one at aIndex if none has. css-tree can map the end of a piece of code,
 * without an original position, after the start of the next one. A mapping
 * whose source index is outside the sources has no original position either:
 * https://tc39.es/ecma426/#sec-DecodeMappingsField
 */
function lastTiedWithSource(aMappings, aIndex, aSourceCount) {
  var last = aMappings[aIndex];
  for (var i = aIndex - 1; i >= 0; i--) {
    var mapping = aMappings[i];
    if (
      last.generatedLine - mapping.generatedLine !== 0 ||
      last.generatedColumn - mapping.generatedColumn !== 0
    ) {
      break;
    }
    if (mapping.source !== null && mapping.source < aSourceCount) {
      return mapping;
    }
  }
  return last;
}

/**
 * Returns the original source, line, and column information for the generated
 * source's line and column positions provided. The only argument is an object
 * with the following properties:
 *
 *   - line: The line number in the generated source.  The line number
 *     is 1-based.
 *   - column: The column number in the generated source.  The column
 *     number is 0-based.
 *   - bias: Either 'SourceMapConsumer.GREATEST_LOWER_BOUND' or
 *     'SourceMapConsumer.LEAST_UPPER_BOUND'. Specifies whether to return the
 *     closest element that is smaller than or greater than the one we are
 *     searching for, respectively, if the exact element cannot be found.
 *     Defaults to 'SourceMapConsumer.GREATEST_LOWER_BOUND'.
 *
 * and an object is returned with the following properties:
 *
 *   - source: The original source file, or null.
 *   - line: The line number in the original source, or null.  The
 *     line number is 1-based.
 *   - column: The column number in the original source, or null.  The
 *     column number is 0-based.
 *   - name: The original identifier, or null.
 */
BasicSourceMapConsumer.prototype.originalPositionFor =
  function SourceMapConsumer_originalPositionFor(aArgs) {
    // util.getArg(), inlined here and below, in the same order.
    if (!('line' in aArgs)) {
      throw new Error('"line" is a required argument.');
    }
    var needleLine = aArgs.line;
    if (!('column' in aArgs)) {
      throw new Error('"column" is a required argument.');
    }
    var needleColumn = aArgs.column;
    var mappings = this._generatedMappings; // parses; may throw, before the checks below, as today
    var bias =
      ('bias' in aArgs ? aArgs.bias : SourceMapConsumer.GREATEST_LOWER_BOUND) ||
      SourceMapConsumer.GREATEST_LOWER_BOUND;

    if (needleLine <= 0) {
      throw new TypeError(
        'Line must be greater than or equal to 1, got ' + needleLine
      );
    }
    if (needleColumn < 0) {
      throw new TypeError(
        'Column must be greater than or equal to 0, got ' + needleColumn
      );
    }

    var useCache =
      this._lookupCacheable &&
      bias != SourceMapConsumer.LEAST_UPPER_BOUND &&
      typeof needleLine === 'number' &&
      typeof needleColumn === 'number';

    // binarySearch.search() with compareByGeneratedPositionsDeflated(…, true),
    // inlined.
    var index = -1;
    var length = mappings.length;
    if (length > 0) {
      var low = -1;
      var high = length;
      var mid, mapping, cmp;
      var lineStarts = this._lineStarts;
      if (
        lineStarts !== false &&
        this._lookupCacheable &&
        typeof needleLine === 'number' &&
        (needleLine | 0) === needleLine
      ) {
        if (lineStarts === null) {
          lineStarts = this._lineStarts = buildLineStarts(mappings);
        }
        if (lineStarts !== false && needleLine < lineStarts.length - 1) {
          // Search only the mappings on the needle's line.
          low = lineStarts[needleLine] - 1;
          high = lineStarts[needleLine + 1];
          if (high - low <= 1) {
            // The line has no mappings. A search of the whole array would
            // find a mapping on another line, which returns nulls below.
            return {
              source: null,
              line: null,
              column: null,
              name: null,
            };
          }
        }
      }
      // From here on as without the index: the last mapping found, when on
      // the needle's line, is inside the line's window, and galloping past
      // the window stops at the next line's first mapping.
      var last = this._lastFoundIndex;
      if (useCache && last >= 0 && last < length) {
        mapping = mappings[last];
        if (
          mapping.generatedLine === needleLine &&
          mapping.generatedColumn <= needleColumn
        ) {
          // The answer is at or after the last mapping found, which is at or
          // before the needle on its line. Gallop forward from it until a
          // mapping is past the needle, and search only that window.
          low = last - 1;
          for (var step = 1; last + step < length; step *= 2) {
            mapping = mappings[last + step];
            cmp = needleLine - mapping.generatedLine;
            if (cmp === 0) cmp = needleColumn - mapping.generatedColumn;
            if (cmp < 0) {
              high = last + step;
              break;
            }
            low = last + step - 1;
          }
        }
      }
      while (true) {
        mid = Math.floor((high - low) / 2) + low;
        mapping = mappings[mid];
        cmp = needleLine - mapping.generatedLine;
        if (cmp === 0) cmp = needleColumn - mapping.generatedColumn;
        if (cmp === 0) {
          index = mid;
          break;
        }
        if (cmp > 0) {
          if (high - mid > 1) {
            low = mid;
            continue;
          }
          index =
            bias == SourceMapConsumer.LEAST_UPPER_BOUND
              ? high < length
                ? high
                : -1
              : mid;
          break;
        }
        if (mid - low > 1) {
          high = mid;
          continue;
        }
        index =
          bias == SourceMapConsumer.LEAST_UPPER_BOUND
            ? mid
            : low < 0
              ? -1
              : low;
        break;
      }
      // Of several mappings at the same generated position, return the last.
      // Generators map the end of one piece of code and then the start of the
      // next at the same position. When the search ended between two mappings,
      // the one before the needle is already the last at its position.
      if (cmp === 0 || bias == SourceMapConsumer.LEAST_UPPER_BOUND) {
        while (index >= 0 && index + 1 < length) {
          var next = mappings[index + 1];
          mapping = mappings[index];
          if (
            next.generatedLine - mapping.generatedLine !== 0 ||
            next.generatedColumn - mapping.generatedColumn !== 0
          )
            break;
          ++index;
        }
      }
    }

    if (index >= 0) {
      var mapping = this._generatedMappings[index];

      if (mapping.generatedLine === needleLine) {
        if (useCache) {
          this._lastFoundIndex = index;
        }
        var absoluteSources = this._absoluteSources;
        if (
          mapping.source === null ||
          mapping.source >= absoluteSources.length
        ) {
          mapping = lastTiedWithSource(mappings, index, absoluteSources.length);
        }
        var source = mapping.source;
        if (source !== null) {
          if (
            this.sourceRoot === this._absoluteSourcesRoot &&
            source >= 0 &&
            source < absoluteSources.length
          ) {
            source = absoluteSources[source];
          } else {
            // The old path: throws 'No element indexed by N' for a bad index, and
            // follows a sourceRoot that was reassigned after construction.
            source = util.computeSourceURL(
              this.sourceRoot,
              this._sources.at(source),
              this._sourceMapURL
            );
          }
        }
        var name = mapping.name;
        if (name !== null) {
          // ECMA-426 reads a name index outside the names as no name.
          name =
            name >= 0 && name < this._names._array.length
              ? this._names.at(name)
              : null;
        }
        return {
          source: source,
          line: mapping.originalLine,
          column: mapping.originalColumn,
          name: name,
        };
      }
    }

    return {
      source: null,
      line: null,
      column: null,
      name: null,
    };
  };

/**
 * Return true if we have the source content for every source in the source
 * map, false otherwise.
 */
BasicSourceMapConsumer.prototype.hasContentsOfAllSources =
  function BasicSourceMapConsumer_hasContentsOfAllSources() {
    if (!this.sourcesContent) {
      return false;
    }
    return (
      this.sourcesContent.length >= this._sources.size() &&
      !this.sourcesContent.some(function (sc) {
        return sc == null;
      })
    );
  };

/**
 * Returns the original source content. The only argument is the url of the
 * original source file. Returns null if no original source content is
 * available.
 */
BasicSourceMapConsumer.prototype.sourceContentFor =
  function SourceMapConsumer_sourceContentFor(aSource, nullOnMissing) {
    if (!this.sourcesContent) {
      return null;
    }

    var index = this._sourceContentIndex(aSource);
    if (index >= 0) {
      return this.sourcesContent[index];
    }

    // This function is used recursively from
    // IndexedSourceMapConsumer.prototype.sourceContentFor. In that case, we
    // don't want to throw if we can't find the source - we just want to
    // return null, so we provide a flag to exit gracefully.
    if (nullOnMissing) {
      return null;
    } else {
      var relativeSource = aSource;
      if (this.sourceRoot != null) {
        relativeSource = util.relative(this.sourceRoot, relativeSource);
      }
      throw new Error('"' + relativeSource + '" is not in the SourceMap.');
    }
  };

/**
 * The index in `sources` of the source that sourceContentFor() returns the
 * content of for aSource, or -1. Besides the names _findSourceIndex()
 * accepts, it accepts two more when the sourceRoot is a URL; see below.
 */
BasicSourceMapConsumer.prototype._sourceContentIndex = function (aSource) {
  var index = this._findSourceIndex(aSource);
  if (index >= 0) {
    return index;
  }

  var relativeSource = aSource;
  if (this.sourceRoot != null) {
    relativeSource = util.relative(this.sourceRoot, relativeSource);
  }

  var url;
  if (this.sourceRoot != null && (url = util.urlParse(this.sourceRoot))) {
    // XXX: file:// URIs and absolute paths lead to unexpected behavior for
    // many users. We can help them out when they expect file:// URIs to
    // behave like it would if they were running a local HTTP server. See
    // https://bugzilla.mozilla.org/show_bug.cgi?id=885597.
    var fileUriAbsPath = relativeSource.replace(/^file:\/\//, '');
    if (url.scheme == 'file' && this._sources.has(fileUriAbsPath)) {
      return this._sources.indexOf(fileUriAbsPath);
    }

    if (
      (!url.path || url.path == '/') &&
      this._sources.has('/' + relativeSource)
    ) {
      return this._sources.indexOf('/' + relativeSource);
    }
  }

  return -1;
};

/**
 * Returns the generated line and column information for the original source,
 * line, and column positions provided. The only argument is an object with
 * the following properties:
 *
 *   - source: The filename of the original source.
 *   - line: The line number in the original source.  The line number
 *     is 1-based.
 *   - column: The column number in the original source.  The column
 *     number is 0-based.
 *   - bias: Either 'SourceMapConsumer.GREATEST_LOWER_BOUND' or
 *     'SourceMapConsumer.LEAST_UPPER_BOUND'. Specifies whether to return the
 *     closest element that is smaller than or greater than the one we are
 *     searching for, respectively, if the exact element cannot be found.
 *     Defaults to 'SourceMapConsumer.GREATEST_LOWER_BOUND'.
 *
 * and an object is returned with the following properties:
 *
 *   - line: The line number in the generated source, or null.  The
 *     line number is 1-based.
 *   - column: The column number in the generated source, or null.
 *     The column number is 0-based.
 */
BasicSourceMapConsumer.prototype.generatedPositionFor =
  function SourceMapConsumer_generatedPositionFor(aArgs) {
    // util.getArg(), inlined here and below, in the same order.
    if (!('source' in aArgs)) {
      throw new Error('"source" is a required argument.');
    }
    var source = aArgs.source;
    source = this._findSourceIndex(source);
    if (source < 0) {
      return {
        line: null,
        column: null,
        lastColumn: null,
      };
    }

    if (!('line' in aArgs)) {
      throw new Error('"line" is a required argument.');
    }
    var originalLine = aArgs.line;
    if (!('column' in aArgs)) {
      throw new Error('"column" is a required argument.');
    }
    var originalColumn = aArgs.column;
    var mappings = this._originalMappings; // may throw, before the checks below, as today
    var bias =
      ('bias' in aArgs ? aArgs.bias : SourceMapConsumer.GREATEST_LOWER_BOUND) ||
      SourceMapConsumer.GREATEST_LOWER_BOUND;

    if (originalLine <= 0) {
      throw new TypeError(
        'Line must be greater than or equal to 1, got ' + originalLine
      );
    }
    if (originalColumn < 0) {
      throw new TypeError(
        'Column must be greater than or equal to 0, got ' + originalColumn
      );
    }

    // binarySearch.search() with compareByOriginalPositions(…, true), inlined.
    var index = -1;
    var length = mappings.length;
    if (length > 0) {
      var low = -1;
      var high = length;
      var mid, mapping, cmp;
      if (
        this._lookupCacheable &&
        typeof originalLine === 'number' &&
        (originalLine | 0) === originalLine
      ) {
        var bySource = this._originalLineStarts;
        if (bySource === null && ++this._reverseLookups >= 16) {
          bySource = this._originalLineStarts =
            buildOriginalLineStarts(mappings);
        }
        var starts =
          bySource === null || bySource === false
            ? undefined
            : bySource[source];
        if (starts !== undefined && originalLine < starts.length - 1) {
          // Search only the source's mappings on the needle's line. The
          // mappings before them are all less than the needle and the ones
          // after are all greater, so the search's answer is the same.
          low = starts[originalLine] - 1;
          high = starts[originalLine + 1];
        }
      }
      if (high - low <= 1) {
        // No mapping on the needle's line: the answer is the mapping just
        // before the window, or with LEAST_UPPER_BOUND the one just after it.
        index =
          bias == SourceMapConsumer.LEAST_UPPER_BOUND
            ? high < length
              ? high
              : -1
            : low;
      } else {
        while (true) {
          mid = Math.floor((high - low) / 2) + low;
          mapping = mappings[mid];
          // strcmp(source, mapping.source)
          if (source === mapping.source) {
            cmp = 0;
          } else if (source === null) {
            cmp = 1;
          } else if (mapping.source === null) {
            cmp = -1;
          } else if (source > mapping.source) {
            cmp = 1;
          } else {
            cmp = -1;
          }
          if (cmp === 0) {
            cmp = originalLine - mapping.originalLine;
            if (cmp === 0) cmp = originalColumn - mapping.originalColumn;
          }
          if (cmp === 0) {
            index = mid;
            break;
          }
          if (cmp > 0) {
            if (high - mid > 1) {
              low = mid;
              continue;
            }
            index =
              bias == SourceMapConsumer.LEAST_UPPER_BOUND
                ? high < length
                  ? high
                  : -1
                : mid;
            break;
          }
          if (mid - low > 1) {
            high = mid;
            continue;
          }
          index =
            bias == SourceMapConsumer.LEAST_UPPER_BOUND
              ? mid
              : low < 0
                ? -1
                : low;
          break;
        }
      }
      // Of several mappings at the same original position, return the first.
      while (index > 0) {
        var previous = mappings[index - 1];
        mapping = mappings[index];
        if (
          mapping.source !== previous.source ||
          mapping.originalLine - previous.originalLine !== 0 ||
          mapping.originalColumn - previous.originalColumn !== 0
        )
          break;
        --index;
      }
    }

    if (index >= 0) {
      var mapping = this._originalMappings[index];

      if (mapping.source === source) {
        return {
          line: mapping.generatedLine,
          column: mapping.generatedColumn,
          lastColumn:
            'lastGeneratedColumn' in mapping
              ? mapping.lastGeneratedColumn
              : null,
        };
      }
    }

    return {
      line: null,
      column: null,
      lastColumn: null,
    };
  };

exports.BasicSourceMapConsumer = BasicSourceMapConsumer;

/**
 * An IndexedSourceMapConsumer instance represents a parsed source map which
 * we can query for information. It differs from BasicSourceMapConsumer in
 * that it takes "indexed" source maps (i.e. ones with a "sections" field) as
 * input.
 *
 * The first parameter is a raw source map (either as a JSON string, or already
 * parsed to an object). According to the spec for indexed source maps, they
 * have the following attributes:
 *
 *   - version: Which version of the source map spec this map is following.
 *   - file: Optional. The generated file this source map is associated with.
 *   - sections: A list of section definitions.
 *
 * Each value under the "sections" field has two fields:
 *   - offset: The offset into the original specified at which this section
 *       begins to apply, defined as an object with a "line" and "column"
 *       field.
 *   - map: A source map definition. This source map could also be indexed,
 *       but doesn't have to be.
 *
 * Older drafts of the spec allowed a "url" field, specifying a URL to retrieve
 * a source map from, instead of the "map" field. Loading section maps from
 * URLs is unsupported, so a section with a "url" and no "map" throws. A
 * section's "map" is used even if it also has a "url".
 *
 * Here's an example source map, taken from the source map spec[0], but
 * modified to omit a section which uses the "url" field.
 *
 *  {
 *    version : 3,
 *    file: "app.js",
 *    sections: [{
 *      offset: {line:100, column:10},
 *      map: {
 *        version : 3,
 *        file: "section.js",
 *        sources: ["foo.js", "bar.js"],
 *        names: ["src", "maps", "are", "fun"],
 *        mappings: "AAAA,E;;ABCDE;"
 *      }
 *    }],
 *  }
 *
 * The second parameter, if given, is a string whose value is the URL
 * at which the source map was found.  This URL is used to compute the
 * sources array.
 *
 * [0]: https://docs.google.com/document/d/1U1RGAehQwRypUTovF1KRlpiOFze0b-_2gc6fAH0KY0k/edit#heading=h.535es3xeprgt
 */
function IndexedSourceMapConsumer(aSourceMap, aSourceMapURL) {
  var sourceMap = aSourceMap;
  if (typeof aSourceMap === 'string') {
    sourceMap = util.parseSourceMapInput(aSourceMap);
  }

  var version = util.getArg(sourceMap, 'version');
  var sections = util.getArg(sourceMap, 'sections');
  var file = util.getArg(sourceMap, 'file', undefined);

  if (version != this._version) {
    throw new Error('Unsupported version: ' + version);
  }

  this._sources = new ArraySet();
  this._names = new ArraySet();

  var lastOffset = {
    line: -1,
    column: 0,
  };
  var maxOffsetLine = 0;
  var ignoreList = [];
  var sourceCount = 0;
  this._sections = sections.map(function (s) {
    // ECMA-426 defines `offset` and `map` for a section, so next to a `map`,
    // `url` is an unrecognized property and is ignored
    // (https://tc39.es/ecma426/#sec-extensions). Loading a section's map from
    // `url` is unsupported (https://github.com/mozilla/source-map/issues/16).
    // A `url` with a missing, null or undefined `map` keeps this error, which
    // says so, instead of failing on the `map`.
    if (s.url && s.map == null) {
      throw new Error('Support for url field in sections not implemented.');
    }
    var offset = util.getArg(s, 'offset');
    var offsetLine = util.getArg(offset, 'line');
    var offsetColumn = util.getArg(offset, 'column');

    if (!isValidOffset(offsetLine) || !isValidOffset(offsetColumn)) {
      throw new Error(
        'Section offset line and column must be non-negative integers.'
      );
    }
    if (offsetLine > MAX_SECTION_OFFSET_LINE) {
      throw new Error(
        'Section offset line must not exceed ' + MAX_SECTION_OFFSET_LINE + '.'
      );
    }

    if (
      offsetLine < lastOffset.line ||
      (offsetLine === lastOffset.line && offsetColumn < lastOffset.column)
    ) {
      throw new Error('Section offsets must be ordered and non-overlapping.');
    }
    lastOffset = offset;

    var consumer = new SourceMapConsumer(util.getArg(s, 'map'), aSourceMapURL);

    // Offsets of a nested indexed map add up with this one, so apply the
    // bound to the total.
    var totalOffsetLine = offsetLine + (consumer._maxOffsetLine || 0);
    if (totalOffsetLine > MAX_SECTION_OFFSET_LINE) {
      throw new Error(
        'Section offset line must not exceed ' +
          MAX_SECTION_OFFSET_LINE +
          ', including offsets of nested sections.'
      );
    }
    if (totalOffsetLine > maxOffsetLine) {
      maxOffsetLine = totalOffsetLine;
    }

    // `sources` lists the sources of every section in order, so a section's
    // indices are shifted by the number of sources before it.
    for (var i = 0; i < consumer.ignoreList.length; i++) {
      ignoreList.push(sourceCount + consumer.ignoreList[i]);
    }
    sourceCount += countSources(consumer);

    return {
      generatedOffset: {
        // The offset fields are 0-based, but we use 1-based indices when
        // encoding/decoding from VLQ.
        generatedLine: offsetLine + 1,
        generatedColumn: offsetColumn + 1,
      },
      consumer: consumer,
    };
  });

  // The largest offset.line of any section, including nested sections.
  this._maxOffsetLine = maxOffsetLine;
  this.ignoreList = ignoreList;
  this._sourceCount = sourceCount;
  // ECMA-426 reads an index map's `file` too, and one that isn't a string as
  // null: https://tc39.es/ecma426/#sec-DecodeIndexSourceMap. Without a
  // `file`, the property stays unset, so `file` is undefined as before.
  if (file !== undefined) {
    this.file = typeof file === 'string' ? file : null;
  }
}

/**
 * The length of `aConsumer.sources`, without building that array: for a
 * nested indexed map, that would copy every source at each level.
 */
function countSources(aConsumer) {
  return aConsumer instanceof IndexedSourceMapConsumer
    ? aConsumer._sourceCount
    : aConsumer._absoluteSources.length;
}

/**
 * Section offsets come from untrusted input and are used as line/column
 * numbers, so only accept non-negative safe integers (rejects NaN, Infinity,
 * strings, fractions, etc).
 */
function isValidOffset(aValue) {
  return (
    typeof aValue === 'number' &&
    aValue >= 0 &&
    aValue <= 9007199254740991 && // Number.MAX_SAFE_INTEGER
    Math.floor(aValue) === aValue
  );
}

IndexedSourceMapConsumer.prototype = Object.create(SourceMapConsumer.prototype);
IndexedSourceMapConsumer.prototype.constructor = SourceMapConsumer;

/**
 * The version of the source mapping spec that we are consuming.
 */
IndexedSourceMapConsumer.prototype._version = 3;

/**
 * The list of original sources.
 */
Object.defineProperty(IndexedSourceMapConsumer.prototype, 'sources', {
  get: function () {
    var sources = [];
    for (var i = 0; i < this._sections.length; i++) {
      // Read the getter once per section: for a nested indexed map it is
      // itself this getter, and re-reading it per item is exponential in the
      // nesting depth (CVE-2026-93749).
      var sectionSources = this._sections[i].consumer.sources;
      for (var j = 0; j < sectionSources.length; j++) {
        sources.push(sectionSources[j]);
      }
    }
    return sources;
  },
});

// Find the last eligible section, including the last of any equal offsets.
function lastSection(sections, line, column) {
  var low = -1;
  var high = sections.length;
  while (high - low > 1) {
    var mid = Math.floor((low + high) / 2);
    var offset = sections[mid].generatedOffset;
    // Section columns are stored 1-based.
    if (
      offset.generatedLine < line ||
      (offset.generatedLine === line && offset.generatedColumn - 1 <= column)
    ) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}

function hasValidSource(mapping, count) {
  return mapping.source !== null && mapping.source < count;
}

// Pick the leaf that will answer the lookup. Only an unmapped segment at
// its very start can lose to a source in an earlier section.
function lowerBoundLeaf(consumer, line, column, tieOnly) {
  var mappings = consumer._generatedMappings;
  if (!mappings.length) return null;
  var count = consumer._absoluteSources.length;
  var unmappedAtStart = false;
  var i, mapping;
  if (tieOnly) {
    // This leaf ends at or before the position we need. Check for a
    // source there before asking the leaf to resolve any source indices.
    for (i = mappings.length - 1; i >= 0; i--) {
      mapping = mappings[i];
      if (
        mapping.generatedLine !== line ||
        mapping.generatedColumn !== column
      ) {
        return null;
      }
      if (hasValidSource(mapping, count)) break;
    }
    if (i < 0) return null;
  } else if (line === 1) {
    // Skip leading unmapped segments at column zero. Any other segment
    // at or before the needle prevents an earlier section from winning.
    i = 0;
    mapping = mappings[0];
    while (
      mapping &&
      mapping.generatedLine === 1 &&
      mapping.generatedColumn === 0 &&
      !hasValidSource(mapping, count)
    ) {
      mapping = mappings[++i];
    }
    if (
      !mapping ||
      mapping.generatedLine !== 1 ||
      mapping.generatedColumn > column
    ) {
      if (i === 0) return null;
      unmappedAtStart = true;
    }
  }
  return {
    consumer: consumer,
    line: line,
    column: column,
    unmappedAtStart: unmappedAtStart,
    inOtherSection: false,
  };
}

// The search came to a broken section next to the one that has the position.
// There is no answer then: the mapping could be in the broken section, so one
// from beyond it could be wrong.
var BROKEN_SECTION = {};

// Never read _generatedMappings on an index map. That would parse every
// section, including ones after the needle.
function findLowerBound(consumer, line, column, tieOnly) {
  var sections = consumer._sections;
  if (!sections) return lowerBoundLeaf(consumer, line, column, tieOnly);

  var fallback = null;
  var current = lastSection(sections, line, column);
  for (var i = current; i >= 0; i--) {
    var section = sections[i];
    var offset = section.generatedOffset;
    var localLine = line - (offset.generatedLine - 1);
    var start = localLine === 1 ? offset.generatedColumn - 1 : 0;
    var localColumn = column - start;
    var hit;
    try {
      hit = findLowerBound(section.consumer, localLine, localColumn, tieOnly);
    } catch (error) {
      // Only the section that has the position may throw.
      if (i === current) throw error;
      hit = BROKEN_SECTION;
    }
    if (hit === BROKEN_SECTION) return fallback || hit;
    if (hit) {
      hit.inOtherSection = hit.inOtherSection || i !== current;
      if (!hit.unmappedAtStart) return hit;
      fallback = hit;
      fallback.unmappedAtStart = line === 1 && start === 0;
      tieOnly = true;
      column = start;
    }
    // Earlier sections can reach this section's start, but no further.
    if (localLine !== 1 || (tieOnly && column > start)) break;
  }
  return fallback;
}

// Find the first mapping at or after a position, on its line, for
// LEAST_UPPER_BOUND. Of several mappings at the same position, the last one
// that has a source is used. In the result, `line` and `column` are for the
// flat `consumer`, and `foundColumn` is for the consumer of this call.
function findUpperBound(consumer, line, column) {
  var sections = consumer._sections;
  if (!sections) return upperBoundLeaf(consumer, line, column);

  var current = lastSection(sections, line, column);
  var i = Math.max(current, 0);
  // An earlier section can end exactly where this one starts.
  while (
    i > 0 &&
    sections[i].generatedOffset.generatedLine === line &&
    sections[i].generatedOffset.generatedColumn - 1 === column
  ) {
    i--;
  }

  var best = null;
  for (; i < sections.length; i++) {
    var offset = sections[i].generatedOffset;
    var localLine = line - (offset.generatedLine - 1);
    var start = localLine === 1 ? offset.generatedColumn - 1 : 0;
    if (localLine < 1 || (best !== null && start > best.foundColumn)) break;

    var hit;
    try {
      hit = findUpperBound(
        sections[i].consumer,
        localLine,
        Math.max(column - start, 0)
      );
    } catch (error) {
      // As in findLowerBound(), only the section that has the position may
      // throw.
      if (i === current) throw error;
      hit = BROKEN_SECTION;
    }
    if (hit === BROKEN_SECTION && i >= current) return best || hit;
    if (hit === null || hit === BROKEN_SECTION) continue;
    hit.foundColumn += start;
    hit.inOtherSection = hit.inOtherSection || i !== current;
    if (
      best === null
        ? i >= current || hit.foundColumn === column
        : hit.foundColumn === best.foundColumn && hit.hasSource
    ) {
      best = hit;
    }
  }
  return best;
}

function upperBoundLeaf(consumer, line, column) {
  var mappings = consumer._generatedMappings;
  var low = -1;
  var high = mappings.length;
  while (high - low > 1) {
    var mid = Math.floor((low + high) / 2);
    if (
      mappings[mid].generatedLine < line ||
      (mappings[mid].generatedLine === line &&
        mappings[mid].generatedColumn < column)
    ) {
      low = mid;
    } else {
      high = mid;
    }
  }
  if (high === mappings.length || mappings[high].generatedLine !== line) {
    return null;
  }
  var found = mappings[high].generatedColumn;
  var count = consumer._absoluteSources.length;
  var hasSource = false;
  while (
    !hasSource &&
    high < mappings.length &&
    mappings[high].generatedLine === line &&
    mappings[high].generatedColumn === found
  ) {
    hasSource = hasValidSource(mappings[high++], count);
  }
  return {
    consumer: consumer,
    line: line,
    column: found,
    foundColumn: found,
    hasSource: hasSource,
    inOtherSection: false,
  };
}

/**
 * Returns the original source, line, and column information for the generated
 * source's line and column positions provided. The only argument is an object
 * with the following properties:
 *
 *   - line: The line number in the generated source.  The line number
 *     is 1-based.
 *   - column: The column number in the generated source.  The column
 *     number is 0-based.
 *
 * and an object is returned with the following properties:
 *
 *   - source: The original source file, or null.
 *   - line: The line number in the original source, or null.  The
 *     line number is 1-based.
 *   - column: The column number in the original source, or null.  The
 *     column number is 0-based.
 *   - name: The original identifier, or null.
 */
IndexedSourceMapConsumer.prototype.originalPositionFor =
  function IndexedSourceMapConsumer_originalPositionFor(aArgs) {
    // Unlike in a flat map, a line given as a string always worked here.
    var line = +util.getArg(aArgs, 'line');
    var column = +util.getArg(aArgs, 'column');
    var hit = null;
    if (aArgs.bias != SourceMapConsumer.LEAST_UPPER_BOUND) {
      hit = findLowerBound(this, line, column, false);
    } else if (column >= 0) {
      hit = findUpperBound(this, line, column);
    }
    if (hit && hit !== BROKEN_SECTION) {
      try {
        return hit.consumer.originalPositionFor(hit);
      } catch (error) {
        // For example, for a source index outside the sources.
        if (!hit.inOtherSection) throw error;
      }
    }
    return { source: null, line: null, column: null, name: null };
  };

/**
 * Return true if we have the source content for every source in the source
 * map, false otherwise.
 */
IndexedSourceMapConsumer.prototype.hasContentsOfAllSources =
  function IndexedSourceMapConsumer_hasContentsOfAllSources() {
    return this._sections.every(function (s) {
      return s.consumer.hasContentsOfAllSources();
    });
  };

/**
 * Returns the original source content. The only argument is the url of the
 * original source file. Returns null if no original source content is
 * available.
 */
IndexedSourceMapConsumer.prototype.sourceContentFor =
  function IndexedSourceMapConsumer_sourceContentFor(aSource, nullOnMissing) {
    // Looking a source up in a section with a sourceRoot throws when
    // util.relative() can't take the source or the sourceRoot: a source that
    // isn't a string, or an invalid sourceRoot such as 0. Such a section is
    // skipped, so that another section can still have the source, and its
    // error is thrown if none has it.
    var error = null;
    for (var i = 0; i < this._sections.length; i++) {
      var section = this._sections[i];

      var content;
      try {
        content = section.consumer.sourceContentFor(aSource, true);
      } catch (e) {
        if (error === null) {
          error = e;
        }
        continue;
      }
      if (content || content === '') {
        return content;
      }
    }
    // A source that's in the map but has no content gives null, as it does
    // with BasicSourceMapConsumer. Only a source that isn't in the map throws.
    if (error === null) {
      if (nullOnMissing || hasSource(this, aSource)) {
        return null;
      }
      throw new Error('"' + aSource + '" is not in the SourceMap.');
    }
    // A section's lookup threw and no section had content for the source.
    // The lookup used to stop at that error, also with nullOnMissing.
    if (hasSource(this, aSource)) {
      return null;
    }
    throw error;
  };

/**
 * Whether aSource is one of aConsumer's sources, under any name its
 * sourceContentFor() accepts. Doesn't parse the mappings.
 */
function hasSource(aConsumer, aSource) {
  if (aConsumer instanceof IndexedSourceMapConsumer) {
    return aConsumer._sections.some(function (section) {
      return hasSource(section.consumer, aSource);
    });
  }
  try {
    return aConsumer._sourceContentIndex(aSource) >= 0;
  } catch (e) {
    // A source or sourceRoot util.relative() can't take: see
    // IndexedSourceMapConsumer#sourceContentFor().
    return false;
  }
}

// SourceMapConsumer.prototype.allGeneratedPositionsFor and
// BasicSourceMapConsumer.prototype.generatedPositionFor search
// this._originalMappings, which holds the mappings of every section with
// their generated positions already shifted by the section offset. They need
// these two methods.

/**
 * Returns the index of a source in this._sources, which holds the URLs of
 * the sources that have mappings, or -1. Accepts any name a section
 * accepts: relative to the section's sourceRoot or a URL from `sources`.
 */
IndexedSourceMapConsumer.prototype._findSourceIndex = function (aSource) {
  // this._sources is filled in by _parseMappings, which runs on first access
  // to the mappings.
  this._generatedMappings;

  for (var i = 0; i < this._sections.length; i++) {
    var consumer = this._sections[i].consumer;
    var index = consumer._findSourceIndex(aSource);
    if (index === -1) {
      continue;
    }

    // The same URL _parseMappings stores the source under.
    var url = util.computeSourceURL(
      consumer.sourceRoot,
      consumer._sources.at(index),
      this._sourceMapURL
    );
    if (this._sources.has(url)) {
      return this._sources.indexOf(url);
    }
  }

  return -1;
};

IndexedSourceMapConsumer.prototype._findMapping =
  BasicSourceMapConsumer.prototype._findMapping;

// Searching the mappings of all sections at once finds the closest mapping
// across sections, the same as for the map without sections.
IndexedSourceMapConsumer.prototype.generatedPositionFor =
  BasicSourceMapConsumer.prototype.generatedPositionFor;

// Computes the spans on this._generatedMappings, the offset-shifted mappings
// of all sections, which the lookups above return. A mapping's span ends
// where the next mapping starts, even if that one is in the next section.
IndexedSourceMapConsumer.prototype.computeColumnSpans =
  BasicSourceMapConsumer.prototype.computeColumnSpans;

/**
 * Parse the mappings in a string in to a data structure which we can easily
 * query (the ordered arrays in the `this.__generatedMappings` and
 * `this.__originalMappings` properties).
 */
IndexedSourceMapConsumer.prototype._parseMappings =
  function IndexedSourceMapConsumer_parseMappings(aStr, aSourceRoot) {
    this.__generatedMappings = [];
    this.__originalMappings = [];
    for (var i = 0; i < this._sections.length; i++) {
      var section = this._sections[i];
      var sectionMappings = section.consumer._generatedMappings;
      // Read after _generatedMappings: a nested index map fills in its names
      // when it parses its mappings.
      var sectionNameCount = section.consumer._names.toArray().length;
      for (var j = 0; j < sectionMappings.length; j++) {
        var mapping = sectionMappings[j];

        // A mapping without a source keeps a null source.
        var source = null;
        if (mapping.source !== null) {
          source = util.computeSourceURL(
            section.consumer.sourceRoot,
            section.consumer._sources.at(mapping.source),
            this._sourceMapURL
          );
          this._sources.add(source);
          source = this._sources.indexOf(source);
        }

        // A name index outside the section's names gives no name, which
        // ECMA-426 allows. Index 0 always did, because it's falsy, so
        // eachMapping() mustn't start throwing for it.
        var name = null;
        if (
          mapping.name !== null &&
          mapping.name >= 0 &&
          mapping.name < sectionNameCount
        ) {
          name = section.consumer._names.at(mapping.name);
          this._names.add(name);
          name = this._names.indexOf(name);
        }

        // The mappings coming from the consumer for the section have
        // generated positions relative to the start of the section, so we
        // need to offset them to be relative to the start of the concatenated
        // generated file. The column offset only applies to the section's
        // first line.
        var adjustedMapping = {
          source: source,
          generatedLine:
            mapping.generatedLine + (section.generatedOffset.generatedLine - 1),
          generatedColumn:
            mapping.generatedColumn +
            (mapping.generatedLine === 1
              ? section.generatedOffset.generatedColumn - 1
              : 0),
          originalLine: mapping.originalLine,
          originalColumn: mapping.originalColumn,
          name: name,
        };

        this.__generatedMappings.push(adjustedMapping);
        if (typeof adjustedMapping.originalLine === 'number') {
          this.__originalMappings.push(adjustedMapping);
        }
      }
    }

    util.stableSort(this.__generatedMappings, util.compareByGeneratedPosition);
    util.stableSort(this.__originalMappings, util.compareByOriginalPositions);
  };

exports.IndexedSourceMapConsumer = IndexedSourceMapConsumer;
