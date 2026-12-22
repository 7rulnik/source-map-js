/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var util = require('./util');
var binarySearch = require('./binary-search');
var ArraySet = require('./array-set').ArraySet;
var base64VLQ = require('./base64-vlq');
var quickSort = require('./quick-sort').quickSort;

var hasNativeMap = typeof Map !== 'undefined';

// Upper bound for a section's `offset.line` in an indexed source map. A flat
// map spends one ';' per generated line, so a tiny indexed map with a huge
// offset.line turns into a huge amount of work and memory once its mappings
// are copied into a SourceMapGenerator (CVE-2026-93749). Ten million lines is
// far beyond any real generated file. Columns are VLQ-encoded as deltas and
// don't amplify, so they only need to be valid integers.
var MAX_SECTION_OFFSET_LINE = 1e7;

var EMPTY_INT32 = new Int32Array(0);
// Sentinel in `lastGenCol` representing `Infinity`. Cannot be `-1` because two
// mappings at column 0 on the same line give `0 - 1 = -1`.
var SPAN_INFINITY = -2;

// Base 64 digit for each character code, or -1.
var BASE64_DIGITS = new Int8Array(128).fill(-1);
(function () {
  var chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (var i = 0; i < chars.length; i++) BASE64_DIGITS[chars.charCodeAt(i)] = i;
})();

/**
 * Mutable internal state held on `consumer._state` so shallow `Object.freeze`,
 * `Object.seal`, or `Object.preventExtensions` on a consumer never breaks lazy
 * parsing, index building, or lookup caches.
 */
function ConsumerState() {
  // 0 = unparsed, 1 = interleaved Int32Array slab storage, 2 = Mapping object storage
  this.parsed = 0;
  this.count = 0;
  // Stride 6: [genLine, genCol, source, origLine, origCol, name]
  this.genSlab = null;
  this.lastGenCol = null;
  this.maxSource = -1;
  this.maxName = -1;
  this.hasUnmapped = false;
  this.fastIter = false;

  // Lazy original-order index. Stride 5: [genLine, genCol, origLine, origCol, name]
  this.origBuilt = false;
  this.origCount = 0;
  this.sourceOffsets = null;
  this.origSlab = null;
  this.oGenIdx = null;

  // Lookup caches & line indexes
  this.lookupCacheable = false;
  this.lastFoundIndex = -1;
  this.lineStarts = null;
  this.lineBounds = null;
  this.originalLineStarts = null;
  this.reverseLookups = 0;

  // _findSourceIndex cache
  this.sourceIndexCache = null;
  this.sourceIndexCacheRoot = null;

  // Lazily materialized Mapping[] caches (or primary storage when parsed === 2)
  this.generatedMappings = null;
  this.originalMappings = null;
}

function trySetProperty(obj, prop, value) {
  if (
    !Object.isFrozen(obj) &&
    (Object.isExtensible(obj) ||
      Object.prototype.hasOwnProperty.call(obj, prop))
  ) {
    obj[prop] = value;
  }
}

function ensureParsed(consumer, state) {
  consumer._parseMappings(consumer._mappings, consumer.sourceRoot);
  if (state.parsed === 0 && consumer.__generatedMappings) {
    state.parsed = 2;
    state.generatedMappings = consumer.__generatedMappings;
  }
}

function materializeGeneratedMappings(state) {
  var count = state.count;
  var data = state.genSlab;
  var lastGenCol = state.lastGenCol;
  var result = new Array(count);
  for (var i = 0, b = 0; i < count; i++, b += 6) {
    var m = new Mapping();
    m.generatedLine = data[b];
    m.generatedColumn = data[b + 1];
    var ol = data[b + 3];
    if (ol !== -1) {
      m.source = data[b + 2];
      m.originalLine = ol;
      m.originalColumn = data[b + 4];
    }
    var nm = data[b + 5];
    if (nm !== -1) {
      m.name = nm;
    }
    if (lastGenCol !== null) {
      var lgc = lastGenCol[i];
      m.lastGeneratedColumn = lgc === SPAN_INFINITY ? Infinity : lgc;
    }
    result[i] = m;
  }
  return result;
}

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
SourceMapConsumer.prototype._state = null;

// `__generatedMappings` and `__originalMappings` are arrays that hold the
// parsed mapping coordinates from the source map's "mappings" attribute. With
// columnar storage, normal lookups do not allocate these `Mapping` objects;
// accessing `_generatedMappings` or `_originalMappings` lazily materializes
// and caches them for backwards compatibility.

SourceMapConsumer.prototype.__generatedMappings = null;
Object.defineProperty(SourceMapConsumer.prototype, '_generatedMappings', {
  configurable: true,
  enumerable: true,
  get: function () {
    if (this.__generatedMappings) {
      return this.__generatedMappings;
    }
    var state = this._state;
    if (state) {
      if (state.generatedMappings) {
        return state.generatedMappings;
      }
      if (state.parsed === 0) {
        ensureParsed(this, state);
      }
      if (state.parsed === 1) {
        var materialized = materializeGeneratedMappings(state);
        state.generatedMappings = materialized;
        trySetProperty(this, '__generatedMappings', materialized);
        return materialized;
      }
      return state.generatedMappings;
    }
    this._parseMappings(this._mappings, this.sourceRoot);
    return this.__generatedMappings;
  },
});

SourceMapConsumer.prototype.__originalMappings = null;
Object.defineProperty(SourceMapConsumer.prototype, '_originalMappings', {
  configurable: true,
  enumerable: true,
  get: function () {
    if (this.__originalMappings) {
      return this.__originalMappings;
    }
    var state = this._state;
    if (state) {
      if (state.originalMappings) {
        return state.originalMappings;
      }
      // Parses and materializes _generatedMappings if needed so both arrays
      // share the exact same Mapping object instances. IndexedSourceMapConsumer
      // fills in state.originalMappings during _parseMappings.
      var genMappings = this._generatedMappings;
      if (state.originalMappings) {
        return state.originalMappings;
      }
      var origMappings;
      if (state.parsed === 1 && genMappings === state.generatedMappings) {
        if (!state.origBuilt) {
          buildOriginalIndex(state);
        }
        var oGenIdx = state.oGenIdx;
        var origCount = state.origCount;
        origMappings = new Array(origCount);
        for (var i = 0; i < origCount; i++) {
          origMappings[i] = genMappings[oGenIdx[i]];
        }
      } else {
        origMappings = buildOriginalMappings(genMappings);
      }
      state.originalMappings = origMappings;
      trySetProperty(this, '__originalMappings', origMappings);
      return origMappings;
    }
    var generatedMappings = this._generatedMappings;
    if (!this.__originalMappings) {
      this.__originalMappings = buildOriginalMappings(generatedMappings);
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

function eachMappingSlow(consumer, aCallback, context, order) {
  var mappings =
    order === SourceMapConsumer.GENERATED_ORDER
      ? consumer._generatedMappings
      : consumer._originalMappings;

  var sourceRoot = consumer.sourceRoot;
  var boundCallback = aCallback.bind(context);
  var names = consumer._names;
  var sources = consumer._sources;
  var sourceMapURL = consumer._sourceMapURL;
  var absoluteSources =
    Array.isArray(consumer._absoluteSources) &&
    sourceRoot === consumer._absoluteSourcesRoot
      ? consumer._absoluteSources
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
}

function eachMappingFallback(consumer, aCallback, aContext, order) {
  var context = aContext || null;
  if (
    order !== SourceMapConsumer.GENERATED_ORDER &&
    order !== SourceMapConsumer.ORIGINAL_ORDER
  ) {
    throw new Error('Unknown order of iteration.');
  }
  var state = consumer._state;
  if (
    state &&
    (consumer.__generatedMappings === null ||
      consumer.__generatedMappings === state.generatedMappings) &&
    (order !== SourceMapConsumer.ORIGINAL_ORDER ||
      consumer.__originalMappings === null ||
      consumer.__originalMappings === state.originalMappings)
  ) {
    if (state.parsed === 0) {
      ensureParsed(consumer, state);
    }
    if (state.parsed === 1) {
      if (order === SourceMapConsumer.ORIGINAL_ORDER && !state.origBuilt) {
        buildOriginalIndex(state);
      }
      if (
        state.fastIter &&
        typeof aCallback === 'function' &&
        consumer.sourceRoot === consumer._absoluteSourcesRoot
      ) {
        if (order === SourceMapConsumer.ORIGINAL_ORDER) {
          return eachMappingOriginal(
            state,
            consumer._absoluteSources,
            consumer._names._array,
            aCallback,
            aContext
          );
        }
        if (state.hasUnmapped) {
          return eachMappingUnmapped(
            state,
            consumer._absoluteSources,
            consumer._names._array,
            aCallback,
            aContext
          );
        }
        // Not consumer.eachMapping(): that would run a caller's override twice.
        return eachMappingBuiltIn.call(consumer, aCallback, aContext, order);
      }
    }
  }
  return eachMappingSlow(consumer, aCallback, context, order);
}

function eachMappingOriginal(
  state,
  absoluteSources,
  namesArr,
  aCallback,
  aContext
) {
  var bound = aCallback.bind(aContext || null);
  var sourceOffsets = state.sourceOffsets;
  var data = state.origSlab;
  var numSources = sourceOffsets.length - 1;

  for (var s = 0; s < numSources; s++) {
    var b = sourceOffsets[s] * 5;
    var end = sourceOffsets[s + 1] * 5 - 4;
    if (b >= end) continue;
    var bucketUrl = absoluteSources[s];
    for (; b < end; b += 5) {
      var nm = data[b + 4];
      bound({
        source: bucketUrl,
        generatedLine: data[b],
        generatedColumn: data[b + 1],
        originalLine: data[b + 2],
        originalColumn: data[b + 3],
        name: nm === -1 ? null : namesArr[nm],
      });
    }
  }
}

function eachMappingUnmapped(
  state,
  absoluteSources,
  namesArr,
  aCallback,
  aContext
) {
  var bound = aCallback.bind(aContext || null);
  var data = state.genSlab;
  var limit = data.length - 5;

  for (var b = 0; b < limit; b += 6) {
    var src = data[b + 2];
    var nm = data[b + 5];
    bound({
      source: src === -1 ? null : absoluteSources[src],
      generatedLine: data[b],
      generatedColumn: data[b + 1],
      originalLine: src === -1 ? null : data[b + 3],
      originalColumn: src === -1 ? null : data[b + 4],
      name: nm === -1 ? null : namesArr[nm],
    });
  }
}

/**
 * Iterate over each mapping between an original source/line/column and a
 * generated line/column in this source map.
 */
SourceMapConsumer.prototype.eachMapping =
  function SourceMapConsumer_eachMapping(aCallback, aContext, aOrder) {
    var order = aOrder || 1;
    var state = this._state;
    if (
      !state ||
      !state.fastIter ||
      state.hasUnmapped ||
      order !== 1 ||
      typeof aCallback !== 'function' ||
      this.sourceRoot !== this._absoluteSourcesRoot ||
      // Stays null on a frozen consumer whose mappings were materialized.
      (this.__generatedMappings !== null &&
        this.__generatedMappings !== state.generatedMappings)
    ) {
      return eachMappingFallback(this, aCallback, aContext, order);
    }

    var bound = aCallback.bind(aContext || null);
    var abs = this._absoluteSources;
    var nms = this._names._array;
    var data = state.genSlab;
    var limit = data.length - 5;

    for (var b = 0; b < limit; b += 6) {
      var nm = data[b + 5];
      bound({
        source: abs[data[b + 2]],
        generatedLine: data[b],
        generatedColumn: data[b + 1],
        originalLine: data[b + 3],
        originalColumn: data[b + 4],
        name: nm === -1 ? null : nms[nm],
      });
    }
  };
var eachMappingBuiltIn = SourceMapConsumer.prototype.eachMapping;

function allGeneratedPositionsForObjects(
  consumer,
  source,
  needleLine,
  needleColumn,
  aArgs
) {
  var mappings = [];
  var needle = {
    source: source,
    originalLine: needleLine,
    originalColumn: needleColumn,
  };
  var originalMappings = consumer._originalMappings;
  var index = consumer._findMapping(
    needle,
    originalMappings,
    'originalLine',
    'originalColumn',
    util.compareByOriginalPositions,
    binarySearch.LEAST_UPPER_BOUND
  );

  if (index >= 0) {
    var found = originalMappings[index];

    if (aArgs.column === undefined) {
      var originalLine = found.originalLine;
      while (
        found &&
        found.source === source &&
        found.originalLine === originalLine
      ) {
        mappings.push({
          line: found.generatedLine,
          column: found.generatedColumn,
          lastColumn:
            'lastGeneratedColumn' in found ? found.lastGeneratedColumn : null,
        });
        found = originalMappings[++index];
      }
    } else {
      var originalColumn = found.originalColumn;
      while (
        found &&
        found.source === source &&
        found.originalLine === needleLine &&
        found.originalColumn == originalColumn
      ) {
        mappings.push({
          line: found.generatedLine,
          column: found.generatedColumn,
          lastColumn:
            'lastGeneratedColumn' in found ? found.lastGeneratedColumn : null,
        });
        found = originalMappings[++index];
      }
    }
  }

  return mappings;
}

/**
 * Returns all generated line and column information for the original source,
 * line, and column provided. If no column is provided, returns all mappings
 * corresponding to a either the line we are searching for or the next
 * closest line that has any mappings. Otherwise, returns all mappings
 * corresponding to the given line and either the column we are searching for
 * or the next closest column that has any offsets.
 */
SourceMapConsumer.prototype.allGeneratedPositionsFor =
  function SourceMapConsumer_allGeneratedPositionsFor(aArgs) {
    if (!('line' in aArgs)) {
      throw new Error('"line" is a required argument.');
    }
    var line = aArgs.line;
    if (!('source' in aArgs)) {
      throw new Error('"source" is a required argument.');
    }
    var needleSource = aArgs.source;
    var needleColumn = 'column' in aArgs ? aArgs.column : 0;

    var source = this._findSourceIndex(needleSource);
    if (source < 0) {
      return [];
    }

    var state = this._state;
    if (
      !state ||
      (this.__generatedMappings !== null &&
        this.__generatedMappings !== state.generatedMappings) ||
      (this.__originalMappings !== null &&
        this.__originalMappings !== state.originalMappings)
    ) {
      return allGeneratedPositionsForObjects(
        this,
        source,
        line,
        needleColumn,
        aArgs
      );
    }
    if (state.parsed === 0) {
      ensureParsed(this, state);
    }
    if (state.parsed !== 1) {
      return allGeneratedPositionsForObjects(
        this,
        source,
        line,
        needleColumn,
        aArgs
      );
    }
    if (!state.origBuilt) {
      buildOriginalIndex(state);
    }

    if (line <= 0) {
      throw new TypeError(
        'Line must be greater than or equal to 1, got ' + line
      );
    }
    if (needleColumn < 0) {
      throw new TypeError(
        'Column must be greater than or equal to 0, got ' + needleColumn
      );
    }

    var mappings = [];
    if (state.origCount === 0) {
      return mappings;
    }

    var bySource = state.originalLineStarts;
    var intLine =
      state.lookupCacheable && typeof line === 'number' && (line | 0) === line;
    if (intLine && bySource === null && ++state.reverseLookups >= 16) {
      bySource = state.originalLineStarts =
        buildOriginalLineStartsColumnar(state);
    }

    var sourceOffsets = state.sourceOffsets;
    if (source >= sourceOffsets.length - 1) {
      return mappings;
    }
    var srcStart = sourceOffsets[source];
    var srcEnd = sourceOffsets[source + 1];
    if (srcStart === srcEnd) {
      return mappings;
    }

    var data = state.origSlab;
    var low = srcStart - 1;
    var high = srcEnd;
    if (intLine && bySource !== null && bySource !== false) {
      var starts = bySource[source];
      if (starts !== undefined && line < starts.length - 1) {
        low = starts[line] - 1;
        high = starts[line + 1];
      }
    }

    var index;
    if (high - low <= 1) {
      index = high < srcEnd ? high : -1;
    } else {
      var mid, midBase, cmp;
      while (true) {
        mid = ((high - low) >>> 1) + low;
        midBase = mid * 5;
        cmp = line - data[midBase + 2];
        if (cmp === 0) cmp = needleColumn - data[midBase + 3];
        if (cmp === 0) {
          index = mid;
          break;
        }
        if (cmp > 0) {
          if (high - mid > 1) {
            low = mid;
            continue;
          }
          index = high < srcEnd ? high : -1;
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

    if (index >= 0) {
      var base = index * 5;
      var foundLine = data[base + 2];
      var foundCol = data[base + 3];
      while (
        index > srcStart &&
        data[base - 3] === foundLine &&
        data[base - 2] === foundCol
      ) {
        --index;
        base -= 5;
      }

      var lastGenCol = state.lastGenCol;
      var oGenIdx = state.oGenIdx;

      if (aArgs.column === undefined) {
        var targetLine = data[base + 2];
        while (index < srcEnd && data[base + 2] === targetLine) {
          var lastColA = null;
          if (lastGenCol !== null) {
            var lgcA = lastGenCol[oGenIdx[index]];
            lastColA = lgcA === SPAN_INFINITY ? Infinity : lgcA;
          }
          mappings.push({
            line: data[base],
            column: data[base + 1],
            lastColumn: lastColA,
          });
          ++index;
          base += 5;
        }
      } else if (data[base + 2] === line) {
        var targetCol = data[base + 3];
        while (
          index < srcEnd &&
          data[base + 2] === line &&
          data[base + 3] === targetCol
        ) {
          var lastColB = null;
          if (lastGenCol !== null) {
            var lgcB = lastGenCol[oGenIdx[index]];
            lastColB = lgcB === SPAN_INFINITY ? Infinity : lgcB;
          }
          mappings.push({
            line: data[base],
            column: data[base + 1],
            lastColumn: lastColB,
          });
          ++index;
          base += 5;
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
  this._state = new ConsumerState();
}

BasicSourceMapConsumer.prototype = Object.create(SourceMapConsumer.prototype);
BasicSourceMapConsumer.prototype.consumer = SourceMapConsumer;

Object.defineProperty(BasicSourceMapConsumer.prototype, '_lineStarts', {
  configurable: true,
  enumerable: true,
  get: function () {
    return this._state ? this._state.lineStarts : null;
  },
});

Object.defineProperty(BasicSourceMapConsumer.prototype, '_originalLineStarts', {
  configurable: true,
  enumerable: true,
  get: function () {
    return this._state ? this._state.originalLineStarts : null;
  },
});

function buildOriginalLineStartsColumnar(state) {
  var length = state.origCount;
  var sourceOffsets = state.sourceOffsets;
  var data = state.origSlab;
  var numSources = sourceOffsets.length - 1;
  var total = 0;
  var squares = 0;

  for (var s = 0; s < numSources; s++) {
    var sStart = sourceOffsets[s];
    var sEnd = sourceOffsets[s + 1];
    if (sStart === sEnd) continue;
    total += data[(sEnd - 1) * 5 + 2] + 2;
    var run = 1;
    var prevLine = data[sStart * 5 + 2];
    for (var b = (sStart + 1) * 5 + 2, bEnd = sEnd * 5 + 2; b < bEnd; b += 5) {
      var curLine = data[b];
      if (curLine === prevLine) {
        run++;
      } else {
        squares += run * run;
        run = 1;
        prevLine = curLine;
      }
    }
    squares += run * run;
  }

  if (!(total <= 4 * length + 1024) || squares > (length * length) / 4) {
    return false;
  }

  var bySource = [];
  for (var src = 0; src < numSources; src++) {
    var start = sourceOffsets[src];
    var end = sourceOffsets[src + 1];
    if (start === end) continue;
    var starts = new Int32Array(data[(end - 1) * 5 + 2] + 2);
    var line = 0;
    for (var k = start, kb = start * 5 + 2; k < end; k++, kb += 5) {
      var origLine = data[kb];
      while (line <= origLine) {
        starts[line++] = k;
      }
    }
    while (line < starts.length) {
      starts[line++] = end;
    }
    bySource[src] = starts;
  }
  return bySource;
}

function buildLineStartsColumnar(state) {
  var data = state.genSlab;
  var length = state.count;
  var lastLine = data[(length - 1) * 6];
  if (!(lastLine <= 4 * length + 1024)) {
    state.lineStarts = false;
    state.lineBounds = false;
    return false;
  }
  var limit = (length * length) / 4;
  var squares = 0;
  // For minified maps with few generated lines (<= 256, at most ~1 KB), keep
  // `lineBounds` internally even when `squares > limit`, so forward lookups
  // still narrow directly to the line's column range without loading `genLine`.
  var keepCompactBounds = lastLine <= 256;
  var exceeded = false;
  var lineStarts = new Int32Array(lastLine + 2);
  var line = 0;
  var start = 0;
  while (start < length) {
    var generatedLine = data[start * 6];
    while (line <= generatedLine) {
      lineStarts[line++] = start;
    }
    var low = start;
    var high = start + 1;
    for (var step = 1; high < length; step *= 2) {
      if (data[high * 6] !== generatedLine) break;
      low = high;
      high = start + step * 2;
    }
    if (high > length) high = length;
    while (high - low > 1) {
      var mid = (low + high) >>> 1;
      if (data[mid * 6] === generatedLine) {
        low = mid;
      } else {
        high = mid;
      }
    }
    squares += (high - start) * (high - start);
    if (squares > limit) {
      exceeded = true;
      if (!keepCompactBounds) {
        state.lineStarts = false;
        state.lineBounds = false;
        return false;
      }
    }
    start = high;
  }
  while (line < lineStarts.length) {
    lineStarts[line++] = length;
  }
  state.lineStarts = exceeded ? false : lineStarts;
  state.lineBounds = lineStarts;
  return lineStarts;
}

// Remembers that _findSourceIndex(aSource) is aIndex, and returns aIndex.
function cacheSourceIndex(aConsumer, aSource, aIndex) {
  var state = aConsumer._state;
  if (hasNativeMap && state && typeof aSource === 'string') {
    if (
      state.sourceIndexCache === null ||
      state.sourceIndexCacheRoot !== aConsumer.sourceRoot
    ) {
      state.sourceIndexCache = new Map();
      state.sourceIndexCacheRoot = aConsumer.sourceRoot;
    }
    if (state.sourceIndexCache.size < 4096) {
      state.sourceIndexCache.set(aSource, aIndex);
    }
  }
  return aIndex;
}

/**
 * Utility function to find the index of a source.  Returns -1 if not
 * found.
 */
BasicSourceMapConsumer.prototype._findSourceIndex = function (aSource) {
  var state = this._state;
  if (
    typeof aSource === 'string' &&
    state !== null &&
    state.sourceIndexCache !== null &&
    state.sourceIndexCacheRoot === this.sourceRoot
  ) {
    var cached = state.sourceIndexCache.get(aSource);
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

function populateFromSourceMapFallback(smc, generatedMappings, sources, names) {
  var state = smc._state;
  var destGeneratedMappings = [];
  var destOriginalMappings = [];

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

  quickSort(destOriginalMappings, util.compareByOriginalPositions);
  state.parsed = 2;
  state.generatedMappings = destGeneratedMappings;
  state.originalMappings = destOriginalMappings;
  smc.__generatedMappings = destGeneratedMappings;
  smc.__originalMappings = destOriginalMappings;
}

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

  var state = (smc._state = new ConsumerState());
  var list = aSourceMap._mappings;
  // A generator from another version of source-map-js may have no _toRows().
  if (
    typeof list._toRows === 'function' &&
    !list._objectMode &&
    list._sourcesSet === aSourceMap._sources &&
    list._namesSet === aSourceMap._names
  ) {
    var rows = list._toRows(state);
    if (rows !== null) {
      state.parsed = 1;
      state.genSlab = rows;
      state.fastIter = true;
      state.lookupCacheable = true;
      return smc;
    }
  }

  var generatedMappings = list.toArray();
  var length = generatedMappings.length;

  if (length === 0) {
    state.parsed = 1;
    state.count = 0;
    state.genSlab = EMPTY_INT32;
    state.fastIter =
      Array.isArray(smc._absoluteSources) && Array.isArray(smc._names._array);
    state.lookupCacheable = true;
    return smc;
  }

  var slab = new Int32Array(length * 6);
  var maxSource = -1;
  var maxName = -1;
  var hasUnmapped = false;
  var lastSource = null;
  var lastSourceIdx = -1;
  var lastName = null;
  var lastNameIdx = -1;

  for (var i = 0, pos = 0; i < length; i++, pos += 6) {
    var srcMapping = generatedMappings[i];
    var gl = srcMapping.generatedLine;
    var gc = srcMapping.generatedColumn;
    var srcStr = srcMapping.source;
    var ol = srcStr ? srcMapping.originalLine : 1;
    var oc = srcStr ? srcMapping.originalColumn : 0;
    if (
      (gl | 0) !== gl ||
      gl < 1 ||
      (gc | 0) !== gc ||
      gc < 0 ||
      (ol | 0) !== ol ||
      ol < 1 ||
      (oc | 0) !== oc ||
      oc < 0
    ) {
      populateFromSourceMapFallback(smc, generatedMappings, sources, names);
      return smc;
    }
    slab[pos] = gl;
    slab[pos + 1] = gc;

    if (srcStr) {
      var srcIdx =
        srcStr === lastSource ? lastSourceIdx : sources.indexOf(srcStr);
      lastSource = srcStr;
      lastSourceIdx = srcIdx;
      if (srcIdx > maxSource) maxSource = srcIdx;
      slab[pos + 2] = srcIdx;
      slab[pos + 3] = ol;
      slab[pos + 4] = oc;

      if (srcMapping.name) {
        var nameStr = srcMapping.name;
        var nameIdx =
          nameStr === lastName ? lastNameIdx : names.indexOf(nameStr);
        lastName = nameStr;
        lastNameIdx = nameIdx;
        if (nameIdx > maxName) maxName = nameIdx;
        slab[pos + 5] = nameIdx;
      } else {
        slab[pos + 5] = -1;
      }
    } else {
      hasUnmapped = true;
      slab[pos + 2] = -1;
      slab[pos + 3] = -1;
      slab[pos + 4] = -1;
      slab[pos + 5] = -1;
    }
  }

  state.parsed = 1;
  state.count = length;
  state.genSlab = slab;
  state.maxSource = maxSource;
  state.maxName = maxName;
  state.hasUnmapped = hasUnmapped;
  state.fastIter =
    Array.isArray(smc._absoluteSources) &&
    maxSource < smc._absoluteSources.length &&
    Array.isArray(smc._names._array) &&
    maxName < smc._names._array.length;
  state.lookupCacheable = true;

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

function readSourcesContent(aSourcesContent) {
  if (!Array.isArray(aSourcesContent)) {
    return aSourcesContent;
  }
  var copy = null;
  for (var i = 0; i < aSourcesContent.length; i++) {
    var content = aSourcesContent[i];
    if (content != null && typeof content !== 'string') {
      if (copy === null) {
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

function compareGeneratedColsAt(slab, a, b) {
  var ab = a * 6;
  var bb = b * 6;
  var cmp = slab[ab + 1] - slab[bb + 1];
  if (cmp !== 0) return cmp;
  var sa = slab[ab + 2] >>> 0;
  var sb = slab[bb + 2] >>> 0;
  if (sa !== sb) return sa > sb ? 1 : -1;
  cmp = slab[ab + 3] - slab[bb + 3];
  if (cmp !== 0) return cmp;
  cmp = slab[ab + 4] - slab[bb + 4];
  if (cmp !== 0) return cmp;
  var na = slab[ab + 5] >>> 0;
  var nb = slab[bb + 5] >>> 0;
  return na > nb ? 1 : na < nb ? -1 : 0;
}

function swapGeneratedCols(slab, a, b) {
  var ab = a * 6;
  var bb = b * 6;
  var t = slab[ab + 1];
  slab[ab + 1] = slab[bb + 1];
  slab[bb + 1] = t;
  t = slab[ab + 2];
  slab[ab + 2] = slab[bb + 2];
  slab[bb + 2] = t;
  t = slab[ab + 3];
  slab[ab + 3] = slab[bb + 3];
  slab[bb + 3] = t;
  t = slab[ab + 4];
  slab[ab + 4] = slab[bb + 4];
  slab[bb + 4] = t;
  t = slab[ab + 5];
  slab[ab + 5] = slab[bb + 5];
  slab[bb + 5] = t;
}

function insertionSortGeneratedCols(slab, lo, hi) {
  for (var i = lo + 1; i <= hi; i++) {
    var ib = i * 6;
    var gc = slab[ib + 1];
    var src = slab[ib + 2];
    var usrc = src >>> 0;
    var ol = slab[ib + 3];
    var oc = slab[ib + 4];
    var nm = slab[ib + 5];
    var unm = nm >>> 0;
    var j = i - 1;
    var jb = ib - 6;
    while (j >= lo) {
      var cmp = slab[jb + 1] - gc;
      if (cmp === 0) {
        var sj = slab[jb + 2] >>> 0;
        if (sj !== usrc) {
          cmp = sj > usrc ? 1 : -1;
        } else {
          cmp = slab[jb + 3] - ol;
          if (cmp === 0) {
            cmp = slab[jb + 4] - oc;
            if (cmp === 0) {
              var nj = slab[jb + 5] >>> 0;
              cmp = nj > unm ? 1 : nj < unm ? -1 : 0;
            }
          }
        }
      }
      if (cmp <= 0) break;
      slab[jb + 7] = slab[jb + 1];
      slab[jb + 8] = slab[jb + 2];
      slab[jb + 9] = slab[jb + 3];
      slab[jb + 10] = slab[jb + 4];
      slab[jb + 11] = slab[jb + 5];
      j--;
      jb -= 6;
    }
    slab[jb + 7] = gc;
    slab[jb + 8] = src;
    slab[jb + 9] = ol;
    slab[jb + 10] = oc;
    slab[jb + 11] = nm;
  }
}

// Sorts rows [start .. end) of a single generated line (where genLine is
// identical across all rows) by compareByGeneratedPositionsDeflatedNoLine.
// Unsigned `(x >>> 0)` places `-1` (null) at 4294967295, after all 0..2^31-1,
// matching `util.strcmp` identically.
function sortGeneratedColumns(slab, start, end) {
  var n = end - start;
  if (n === 2) {
    if (compareGeneratedColsAt(slab, start, start + 1) > 0) {
      swapGeneratedCols(slab, start, start + 1);
    }
    return;
  }
  if (n < 20) {
    insertionSortGeneratedCols(slab, start, end - 1);
    return;
  }

  var stack = new Int32Array(64);
  var sp = 0;
  var lo = start;
  var hi = end - 1;

  while (true) {
    if (hi - lo + 1 < 20) {
      insertionSortGeneratedCols(slab, lo, hi);
      if (sp === 0) break;
      hi = stack[--sp];
      lo = stack[--sp];
      continue;
    }

    var mid = (lo + hi) >>> 1;
    if (compareGeneratedColsAt(slab, lo, mid) > 0) {
      swapGeneratedCols(slab, lo, mid);
    }
    if (compareGeneratedColsAt(slab, lo, hi) > 0) {
      swapGeneratedCols(slab, lo, hi);
    }
    if (compareGeneratedColsAt(slab, mid, hi) > 0) {
      swapGeneratedCols(slab, mid, hi);
    }

    var mb = mid * 6;
    var pGC = slab[mb + 1];
    var pSrc = slab[mb + 2] >>> 0;
    var pOL = slab[mb + 3];
    var pOC = slab[mb + 4];
    var pNm = slab[mb + 5] >>> 0;

    var i = lo;
    var j = hi;
    var ib = i * 6;
    var jb = j * 6;
    while (true) {
      while (true) {
        var cmpL = slab[ib + 1] - pGC;
        if (cmpL === 0) {
          var sL = slab[ib + 2] >>> 0;
          if (sL !== pSrc) {
            cmpL = sL > pSrc ? 1 : -1;
          } else {
            cmpL = slab[ib + 3] - pOL;
            if (cmpL === 0) {
              cmpL = slab[ib + 4] - pOC;
              if (cmpL === 0) {
                var nL = slab[ib + 5] >>> 0;
                cmpL = nL > pNm ? 1 : nL < pNm ? -1 : 0;
              }
            }
          }
        }
        if (cmpL >= 0) break;
        i++;
        ib += 6;
      }
      while (true) {
        var cmpR = slab[jb + 1] - pGC;
        if (cmpR === 0) {
          var sR = slab[jb + 2] >>> 0;
          if (sR !== pSrc) {
            cmpR = sR > pSrc ? 1 : -1;
          } else {
            cmpR = slab[jb + 3] - pOL;
            if (cmpR === 0) {
              cmpR = slab[jb + 4] - pOC;
              if (cmpR === 0) {
                var nR = slab[jb + 5] >>> 0;
                cmpR = nR > pNm ? 1 : nR < pNm ? -1 : 0;
              }
            }
          }
        }
        if (cmpR <= 0) break;
        j--;
        jb -= 6;
      }
      if (i <= j) {
        swapGeneratedCols(slab, i, j);
        i++;
        ib += 6;
        j--;
        jb -= 6;
      } else {
        break;
      }
    }

    if (j - lo > hi - i) {
      if (i < hi) {
        stack[sp++] = lo;
        stack[sp++] = j;
        lo = i;
      } else {
        hi = j;
      }
    } else {
      if (lo < j) {
        stack[sp++] = i;
        stack[sp++] = hi;
        hi = j;
      } else {
        lo = i;
      }
    }
  }
}

// Cold fallback triggered only if a segment coordinate exceeds signed Int32 max
// (e.g., originalLine = 2^31 in dog-fooding tests) or has a negative name index.
function _parseMappingsBig(consumer, aStr) {
  var generatedLine = 1;
  var previousGeneratedColumn = 0;
  var previousOriginalLine = 0;
  var previousOriginalColumn = 0;
  var previousSource = 0;
  var previousName = 0;
  var length = aStr.length;
  var index = 0;
  var generatedMappings = [];
  var sourceCount = consumer._absoluteSources.length;
  var padding = null;
  var temp = {};
  var segment = [0, 0, 0, 0, 0];

  while (index < length) {
    if (aStr.charAt(index) === ';') {
      generatedLine++;
      index++;
      previousGeneratedColumn = 0;
    } else if (aStr.charAt(index) === ',') {
      index++;
    } else {
      var mapping = new Mapping();
      mapping.generatedLine = generatedLine;

      var segmentLength = 0;
      while (index < length && !consumer._charIsMappingSeparator(aStr, index)) {
        base64VLQ.decode(aStr, index, temp);
        if (segmentLength < 5) segment[segmentLength] = temp.value;
        segmentLength++;
        index = temp.rest;
      }

      if (segmentLength === 2) {
        throw new Error('Found a source, but no line and column');
      }
      if (segmentLength === 3) {
        throw new Error('Found a source and line, but no column');
      }

      mapping.generatedColumn = previousGeneratedColumn + segment[0];
      previousGeneratedColumn = mapping.generatedColumn;

      if (segmentLength > 1) {
        mapping.source = previousSource + segment[1];
        previousSource += segment[1];

        mapping.originalLine = previousOriginalLine + segment[2];
        previousOriginalLine = mapping.originalLine;
        mapping.originalLine += 1;

        mapping.originalColumn = previousOriginalColumn + segment[3];
        previousOriginalColumn = mapping.originalColumn;

        if (previousOriginalLine < 0 || previousOriginalColumn < 0) {
          mapping.source = null;
          mapping.originalLine = null;
          mapping.originalColumn = null;
        }

        if (segmentLength > 4) {
          mapping.name = previousName + segment[4];
          previousName += segment[4];
        }
      }

      if (mapping.generatedColumn >= 0) {
        generatedMappings.push(mapping);
        if (
          typeof mapping.originalLine === 'number' &&
          (mapping.source < 0 || mapping.source >= sourceCount)
        ) {
          if (mapping.source < 0) {
            buildOriginalMappings([mapping]);
          } else {
            if (padding === null) padding = [];
            while (padding.length <= mapping.source) padding.push(null);
          }
        }
      }
    }
  }

  quickSort(generatedMappings, util.compareByGeneratedPositionsDeflated);

  var state = consumer._state;
  if (state) {
    state.parsed = 2;
    state.generatedMappings = generatedMappings;
    state.originalMappings = null;
  }
  trySetProperty(consumer, '__generatedMappings', generatedMappings);
  trySetProperty(consumer, '__originalMappings', null);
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
    // The loop used to read the string with charAt(). Call it once so that a
    // mappings value that isn't a string (an array, a Buffer) still throws
    // "aStr.charAt is not a function".
    if (typeof aStr !== 'string' && index < length) {
      aStr.charAt(index);
    }

    var cap =
      length === 0 ? 0 : Math.min(357913940, Math.max(64, (length / 5) | 0));
    var slab = cap === 0 ? EMPTY_INT32 : new Int32Array(cap * 6);
    var count = 0;
    var pos = 0;
    var maxSource = -1;
    var maxName = -1;
    var hasUnmapped = false;

    var sourceCount = this._absoluteSources.length;
    var padding = null;
    var value, ch, digit, continuation, result, shift;
    var segment = [0, 0, 0, 0, 0];
    var segmentLength = 0;

    var subarrayStart = 0;
    var lineSorted = true;
    var lastColumn = -1;

    while (index < length) {
      ch = aStr.charCodeAt(index);
      if (ch === 59 /* ';' */) {
        generatedLine++;
        index++;
        previousGeneratedColumn = 0;

        if (!lineSorted) {
          sortGeneratedColumns(slab, subarrayStart, count);
        }
        subarrayStart = count;
        lineSorted = true;
        lastColumn = -1;
      } else if (ch === 44 /* ',' */) {
        index++;
      } else {
        // Decode every value up to the next ',' or ';'. `ch` already holds
        // `aStr.charCodeAt(index)` on entry and at the end of each iteration.
        segmentLength = 0;
        do {
          index++;
          digit = ch < 128 ? BASE64_DIGITS[ch] : -1;
          if (digit === -1) {
            throw new Error('Invalid base64 digit: ' + aStr.charAt(index - 1));
          }
          if (digit < 32) {
            value = digit >>> 1;
            if ((digit & 1) === 1) value = -value;
          } else {
            result = digit & 31;
            shift = 5;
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
          }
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

        var genCol = previousGeneratedColumn + segment[0];
        previousGeneratedColumn = genCol;

        var src = -1;
        var origLine = -1;
        var origCol = -1;
        var nm = -1;
        var hasOrig = false;

        if (segmentLength > 1) {
          var rawSrc = previousSource + segment[1];
          previousSource = rawSrc;

          var origLine0 = previousOriginalLine + segment[2];
          previousOriginalLine = origLine0;

          var rawOrigCol = previousOriginalColumn + segment[3];
          previousOriginalColumn = rawOrigCol;

          if (origLine0 >= 0 && rawOrigCol >= 0) {
            src = rawSrc;
            origLine = origLine0 + 1;
            origCol = rawOrigCol;
            hasOrig = true;
          }

          if (segmentLength > 4) {
            nm = previousName + segment[4];
            previousName = nm;
          }
        }

        if (genCol < 0) {
          continue;
        }

        if (hasOrig && (src < 0 || src >= sourceCount)) {
          if (src < 0) {
            var bad = new Mapping();
            bad.source = src;
            bad.originalLine = origLine;
            buildOriginalMappings([bad]);
          } else {
            if (padding === null) padding = [];
            while (padding.length <= src) padding.push(null);
          }
        }

        if (
          generatedLine > 2147483647 ||
          genCol > 2147483647 ||
          origLine > 2147483647 ||
          origCol > 2147483647 ||
          src >= 2147483647 ||
          (segmentLength > 4 && (nm < 0 || nm >= 2147483647)) ||
          count >= 357913940
        ) {
          return _parseMappingsBig(this, aStr);
        }

        if (count === cap) {
          var newCap = cap === 0 ? 64 : cap > 178956970 ? 357913940 : cap * 2;
          var next = new Int32Array(newCap * 6);
          next.set(slab);
          slab = next;
          cap = newCap;
        }

        slab[pos] = generatedLine;
        slab[pos + 1] = genCol;
        slab[pos + 2] = src;
        slab[pos + 3] = origLine;
        slab[pos + 4] = origCol;
        slab[pos + 5] = nm;
        pos += 6;
        count++;

        if (hasOrig) {
          if (src > maxSource) {
            maxSource = src;
          }
        } else {
          hasUnmapped = true;
        }
        if (nm > maxName) {
          maxName = nm;
        }
        if (genCol <= lastColumn) lineSorted = false;
        lastColumn = genCol;
      }
    }

    if (!lineSorted) {
      sortGeneratedColumns(slab, subarrayStart, count);
    }

    // Trim excess capacity if a doubling left significant unused tail memory,
    // or view the exact populated prefix so `genSlab.length === count * 6`.
    if (cap - count > 1024 && cap > count + (count >>> 1)) {
      slab = slab.slice(0, pos);
    } else if (pos < slab.length) {
      slab = slab.subarray(0, pos);
    }

    var state = this._state;
    if (!state) {
      state = this._state = new ConsumerState();
    }
    state.parsed = 1;
    state.count = count;
    state.genSlab = slab;
    state.lastGenCol = null;
    state.maxSource = maxSource;
    state.maxName = maxName;
    state.hasUnmapped = hasUnmapped;
    state.fastIter =
      Array.isArray(this._absoluteSources) &&
      maxSource < this._absoluteSources.length &&
      Array.isArray(this._names._array) &&
      maxName < this._names._array.length;
    state.origBuilt = false;
    state.origCount = 0;
    state.sourceOffsets = null;
    state.origSlab = null;
    state.oGenIdx = null;
    state.generatedMappings = null;
    state.originalMappings = null;
    state.lookupCacheable = true;
    state.lastFoundIndex = -1;
    state.lineStarts = null;
    state.lineBounds = null;
    state.originalLineStarts = null;
    state.reverseLookups = 0;
  };

function compareOrigIndices(genSlab, a, b) {
  var ab = a * 6;
  var bb = b * 6;
  var cmp = genSlab[ab + 3] - genSlab[bb + 3];
  if (cmp !== 0) return cmp;
  cmp = genSlab[ab + 4] - genSlab[bb + 4];
  if (cmp !== 0) return cmp;
  cmp = genSlab[ab + 1] - genSlab[bb + 1];
  if (cmp !== 0) return cmp;
  cmp = genSlab[ab] - genSlab[bb];
  if (cmp !== 0) return cmp;
  var na = genSlab[ab + 5] >>> 0;
  var nb = genSlab[bb + 5] >>> 0;
  return na > nb ? 1 : na < nb ? -1 : 0;
}

function insertionSortOrigBucket(origOrder, lo, hi, genSlab) {
  for (var i = lo + 1; i <= hi; i++) {
    var idx = origOrder[i];
    var ib = idx * 6;
    var ol = genSlab[ib + 3];
    var oc = genSlab[ib + 4];
    var gc = genSlab[ib + 1];
    var gl = genSlab[ib];
    var nm = genSlab[ib + 5] >>> 0;
    var j = i - 1;
    while (j >= lo) {
      var jIdx = origOrder[j];
      var jb = jIdx * 6;
      var cmp = genSlab[jb + 3] - ol;
      if (cmp === 0) {
        cmp = genSlab[jb + 4] - oc;
        if (cmp === 0) {
          cmp = genSlab[jb + 1] - gc;
          if (cmp === 0) {
            cmp = genSlab[jb] - gl;
            if (cmp === 0) {
              var nj = genSlab[jb + 5] >>> 0;
              cmp = nj > nm ? 1 : nj < nm ? -1 : 0;
            }
          }
        }
      }
      if (cmp <= 0) break;
      origOrder[j + 1] = jIdx;
      j--;
    }
    origOrder[j + 1] = idx;
  }
}

function sortOriginalBucket(origOrder, start, end, genSlab, stack) {
  var lo = start;
  var hi = end - 1;
  if (hi - lo + 1 < 20) {
    insertionSortOrigBucket(origOrder, lo, hi, genSlab);
    return;
  }

  var sp = 0;
  while (true) {
    if (hi - lo + 1 < 20) {
      insertionSortOrigBucket(origOrder, lo, hi, genSlab);
      if (sp === 0) break;
      hi = stack[--sp];
      lo = stack[--sp];
      continue;
    }

    var mid = (lo + hi) >>> 1;
    var t;
    if (compareOrigIndices(genSlab, origOrder[lo], origOrder[mid]) > 0) {
      t = origOrder[lo];
      origOrder[lo] = origOrder[mid];
      origOrder[mid] = t;
    }
    if (compareOrigIndices(genSlab, origOrder[lo], origOrder[hi]) > 0) {
      t = origOrder[lo];
      origOrder[lo] = origOrder[hi];
      origOrder[hi] = t;
    }
    if (compareOrigIndices(genSlab, origOrder[mid], origOrder[hi]) > 0) {
      t = origOrder[mid];
      origOrder[mid] = origOrder[hi];
      origOrder[hi] = t;
    }

    var pb = origOrder[mid] * 6;
    var pOL = genSlab[pb + 3];
    var pOC = genSlab[pb + 4];
    var pGC = genSlab[pb + 1];
    var pGL = genSlab[pb];
    var pNm = genSlab[pb + 5] >>> 0;

    var i = lo;
    var j = hi;
    while (true) {
      while (true) {
        var lb = origOrder[i] * 6;
        var cmpL = genSlab[lb + 3] - pOL;
        if (cmpL === 0) {
          cmpL = genSlab[lb + 4] - pOC;
          if (cmpL === 0) {
            cmpL = genSlab[lb + 1] - pGC;
            if (cmpL === 0) {
              cmpL = genSlab[lb] - pGL;
              if (cmpL === 0) {
                var nl = genSlab[lb + 5] >>> 0;
                cmpL = nl > pNm ? 1 : nl < pNm ? -1 : 0;
              }
            }
          }
        }
        if (cmpL >= 0) break;
        i++;
      }
      while (true) {
        var rb = origOrder[j] * 6;
        var cmpR = genSlab[rb + 3] - pOL;
        if (cmpR === 0) {
          cmpR = genSlab[rb + 4] - pOC;
          if (cmpR === 0) {
            cmpR = genSlab[rb + 1] - pGC;
            if (cmpR === 0) {
              cmpR = genSlab[rb] - pGL;
              if (cmpR === 0) {
                var nr = genSlab[rb + 5] >>> 0;
                cmpR = nr > pNm ? 1 : nr < pNm ? -1 : 0;
              }
            }
          }
        }
        if (cmpR <= 0) break;
        j--;
      }
      if (i <= j) {
        t = origOrder[i];
        origOrder[i] = origOrder[j];
        origOrder[j] = t;
        i++;
        j--;
      } else {
        break;
      }
    }

    if (j - lo > hi - i) {
      if (i < hi) {
        stack[sp++] = lo;
        stack[sp++] = j;
        lo = i;
      } else {
        hi = j;
      }
    } else {
      if (lo < j) {
        stack[sp++] = i;
        stack[sp++] = hi;
        hi = j;
      } else {
        lo = i;
      }
    }
  }
}

/**
 * Builds the interleaved original-order index on `state` using a counting-sort
 * scatter by `source`, skipping per-source sorting when a source's mappings
 * are already in original order, and materializing `origSlab` (stride 5).
 */
function buildOriginalIndex(state) {
  if (state.maxSource < 0 || state.count === 0) {
    state.origBuilt = true;
    state.origCount = 0;
    state.sourceOffsets = EMPTY_INT32;
    state.origSlab = EMPTY_INT32;
    state.oGenIdx = EMPTY_INT32;
    return;
  }

  var count = state.count;
  var genSlab = state.genSlab;
  var numSources = state.maxSource + 1;

  var sourceOffsets;
  var origOrder;
  var totalMapped = 0;

  if (numSources === 1) {
    // Fast single-pass path for 1-source maps (e.g. react.js.map, babel.min.js.map).
    origOrder = new Int32Array(count);
    var prevBase0 = -1;
    var unsorted0 = false;
    for (var m = 0, mb = 0; m < count; m++, mb += 6) {
      var ol0 = genSlab[mb + 3];
      if (ol0 === -1) continue;
      origOrder[totalMapped++] = m;
      if (!unsorted0 && prevBase0 !== -1) {
        var d0 = genSlab[prevBase0 + 3] - ol0;
        if (d0 === 0) {
          d0 = genSlab[prevBase0 + 4] - genSlab[mb + 4];
          if (d0 === 0) {
            d0 = genSlab[prevBase0 + 1] - genSlab[mb + 1];
            if (d0 === 0) {
              d0 = genSlab[prevBase0] - genSlab[mb];
              if (d0 === 0) {
                var np0 = genSlab[prevBase0 + 5] >>> 0;
                var ni0 = genSlab[mb + 5] >>> 0;
                d0 = np0 > ni0 ? 1 : np0 < ni0 ? -1 : 0;
              }
            }
          }
        }
        if (d0 > 0) {
          unsorted0 = true;
        }
      }
      prevBase0 = mb;
    }
    if (totalMapped < count) {
      origOrder =
        count - totalMapped > 1024 && count > totalMapped + (totalMapped >>> 1)
          ? origOrder.slice(0, totalMapped)
          : origOrder.subarray(0, totalMapped);
    }
    sourceOffsets = new Int32Array(2);
    sourceOffsets[1] = totalMapped;
    if (unsorted0 && totalMapped > 1) {
      sortOriginalBucket(
        origOrder,
        0,
        totalMapped,
        genSlab,
        new Int32Array(64)
      );
    }
  } else {
    var counts = new Int32Array(numSources);
    var lastBase = new Int32Array(numSources);
    lastBase.fill(-1);
    var unsorted = new Uint8Array(numSources);

    for (var i = 0, ib = 0; i < count; i++, ib += 6) {
      var ol = genSlab[ib + 3];
      if (ol === -1) continue;
      var src = genSlab[ib + 2];
      counts[src]++;
      if (unsorted[src] === 0) {
        var prevB = lastBase[src];
        if (prevB !== -1) {
          var d = genSlab[prevB + 3] - ol;
          if (d === 0) {
            d = genSlab[prevB + 4] - genSlab[ib + 4];
            if (d === 0) {
              d = genSlab[prevB + 1] - genSlab[ib + 1];
              if (d === 0) {
                d = genSlab[prevB] - genSlab[ib];
                if (d === 0) {
                  var np = genSlab[prevB + 5] >>> 0;
                  var ni = genSlab[ib + 5] >>> 0;
                  d = np > ni ? 1 : np < ni ? -1 : 0;
                }
              }
            }
          }
          if (d > 0) {
            unsorted[src] = 1;
          }
        }
        lastBase[src] = ib;
      }
    }

    sourceOffsets = new Int32Array(numSources + 1);
    for (var s = 0; s < numSources; s++) {
      var c = counts[s];
      sourceOffsets[s] = totalMapped;
      counts[s] = totalMapped;
      totalMapped += c;
    }
    sourceOffsets[numSources] = totalMapped;

    origOrder = new Int32Array(totalMapped);
    for (var idx = 0, idxB = 0; idx < count; idx++, idxB += 6) {
      if (genSlab[idxB + 3] !== -1) {
        origOrder[counts[genSlab[idxB + 2]]++] = idx;
      }
    }

    var stack = null;
    for (var b = 0; b < numSources; b++) {
      if (unsorted[b] !== 0) {
        var start = sourceOffsets[b];
        var end = sourceOffsets[b + 1];
        if (end - start > 1) {
          if (stack === null) stack = new Int32Array(64);
          sortOriginalBucket(origOrder, start, end, genSlab, stack);
        }
      }
    }
  }

  var origSlab = new Int32Array(totalMapped * 5);
  for (var k = 0, ob = 0; k < totalMapped; k++, ob += 5) {
    var gb = origOrder[k] * 6;
    origSlab[ob] = genSlab[gb];
    origSlab[ob + 1] = genSlab[gb + 1];
    origSlab[ob + 2] = genSlab[gb + 3];
    origSlab[ob + 3] = genSlab[gb + 4];
    origSlab[ob + 4] = genSlab[gb + 5];
  }

  state.origBuilt = true;
  state.origCount = totalMapped;
  state.sourceOffsets = sourceOffsets;
  state.origSlab = origSlab;
  state.oGenIdx = origOrder;
}

/**
 * Legacy object-based original-order builder for fallback consumers.
 */
function buildOriginalMappings(generatedMappings) {
  var originalMappings = [];
  for (var j = 0; j < generatedMappings.length; j++) {
    var mapping = generatedMappings[j];
    if (typeof mapping.originalLine === 'number') {
      var currentSource = mapping.source;
      while (originalMappings.length <= currentSource) {
        originalMappings.push(null);
      }
      if (originalMappings[currentSource] === null) {
        originalMappings[currentSource] = [];
      }
      originalMappings[currentSource].push(mapping);
    }
  }

  var sourceBuckets = [];
  for (var i = 0; i < originalMappings.length; i++) {
    if (originalMappings[i] != null) {
      quickSort(originalMappings[i], util.compareByOriginalPositionsNoSource);
      sourceBuckets.push(originalMappings[i]);
    }
  }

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
    var state = this._state;
    if (
      state &&
      (this.__generatedMappings === null ||
        this.__generatedMappings === state.generatedMappings)
    ) {
      if (state.parsed === 0) {
        ensureParsed(this, state);
      }
      if (state.parsed === 1) {
        var count = state.count;
        if (state.lastGenCol === null) {
          var lastGenCol = new Int32Array(count);
          if (count > 0) {
            var data = state.genSlab;
            for (var i = 0, b = 0; i < count - 1; i++, b += 6) {
              lastGenCol[i] =
                data[b] === data[b + 6] ? data[b + 7] - 1 : SPAN_INFINITY;
            }
            lastGenCol[count - 1] = SPAN_INFINITY;
          }
          state.lastGenCol = lastGenCol;
        }
        var materialized = state.generatedMappings;
        if (materialized !== null) {
          var spans = state.lastGenCol;
          for (var k = 0; k < count; k++) {
            var lgc = spans[k];
            materialized[k].lastGeneratedColumn =
              lgc === SPAN_INFINITY ? Infinity : lgc;
          }
        }
        return;
      }
    }

    var mappings = this._generatedMappings;
    for (var index = 0; index < mappings.length; ++index) {
      var mapping = mappings[index];
      if (index + 1 < mappings.length) {
        var nextMapping = mappings[index + 1];
        if (mapping.generatedLine === nextMapping.generatedLine) {
          mapping.lastGeneratedColumn = nextMapping.generatedColumn - 1;
          continue;
        }
      }
      mapping.lastGeneratedColumn = Infinity;
    }
  };

// Whole-array columnar binary search used only when `lineBounds` is `false`
// (far generated line gaps) or when `needleLine` is not a 32-bit integer.
function searchGeneratedLineAndCol(
  state,
  needleLine,
  needleColumn,
  bias,
  useCache
) {
  var data = state.genSlab;
  var length = state.count;
  var low = -1;
  var high = length;
  var last = state.lastFoundIndex;
  var cmp;

  if (useCache && last >= 0 && last < length) {
    var lastBase = last * 6;
    if (data[lastBase] === needleLine && data[lastBase + 1] <= needleColumn) {
      low = last - 1;
      for (var step = 1; last + step < length; step *= 2) {
        var stepBase = (last + step) * 6;
        cmp = needleLine - data[stepBase];
        if (cmp === 0) cmp = needleColumn - data[stepBase + 1];
        if (cmp < 0) {
          high = last + step;
          break;
        }
        low = last + step - 1;
      }
    }
  }

  var mid, midBase, index;
  while (true) {
    mid = ((high - low) >>> 1) + low;
    midBase = mid * 6;
    cmp = needleLine - data[midBase];
    if (cmp === 0) cmp = needleColumn - data[midBase + 1];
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
      bias == SourceMapConsumer.LEAST_UPPER_BOUND ? mid : low < 0 ? -1 : low;
    break;
  }

  if (index >= 0) {
    var base = index * 6;
    if (data[base] === needleLine) {
      var foundCol = data[base + 1];
      while (
        index > 0 &&
        data[base - 6] === needleLine &&
        data[base - 5] === foundCol
      ) {
        --index;
        base -= 6;
      }
      return index;
    }
  }
  return -1;
}

function originalPositionForObjects(consumer, needleLine, needleColumn, aArgs) {
  var needle = {
    generatedLine: needleLine,
    generatedColumn: needleColumn,
  };
  var mappings = consumer._generatedMappings;
  var index = consumer._findMapping(
    needle,
    mappings,
    'generatedLine',
    'generatedColumn',
    util.compareByGeneratedPositionsDeflated,
    aArgs.bias
  );

  if (index >= 0) {
    var found = mappings[index];
    if (found.generatedLine === needle.generatedLine) {
      var source = found.source;
      if (source !== null) {
        source = util.computeSourceURL(
          consumer.sourceRoot,
          consumer._sources.at(source),
          consumer._sourceMapURL
        );
      }
      var name = found.name;
      if (name !== null) {
        name = consumer._names.at(name);
      }
      return {
        source: source,
        line: found.originalLine,
        column: found.originalColumn,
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
}

/**
 * Returns the original source, line, and column information for the generated
 * source's line and column positions provided.
 */
BasicSourceMapConsumer.prototype.originalPositionFor =
  function SourceMapConsumer_originalPositionFor(aArgs) {
    if (!('line' in aArgs)) {
      throw new Error('"line" is a required argument.');
    }
    var needleLine = aArgs.line;
    if (!('column' in aArgs)) {
      throw new Error('"column" is a required argument.');
    }
    var needleColumn = aArgs.column;

    var state = this._state;
    if (
      !state ||
      (this.__generatedMappings !== null &&
        this.__generatedMappings !== state.generatedMappings)
    ) {
      return originalPositionForObjects(this, needleLine, needleColumn, aArgs);
    }
    if (state.parsed === 0) {
      ensureParsed(this, state);
    }
    if (state.parsed !== 1) {
      return originalPositionForObjects(this, needleLine, needleColumn, aArgs);
    }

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

    var count = state.count;
    if (count === 0) {
      return { source: null, line: null, column: null, name: null };
    }

    var data = state.genSlab;
    var useCache =
      state.lookupCacheable &&
      bias != SourceMapConsumer.LEAST_UPPER_BOUND &&
      typeof needleLine === 'number' &&
      typeof needleColumn === 'number';

    var index = -1;
    var lineBounds = state.lineBounds;
    if (
      lineBounds !== false &&
      state.lookupCacheable &&
      typeof needleLine === 'number' &&
      (needleLine | 0) === needleLine
    ) {
      if (lineBounds === null) {
        lineBounds = buildLineStartsColumnar(state);
      }
      if (lineBounds !== false) {
        if (needleLine >= lineBounds.length - 1) {
          return { source: null, line: null, column: null, name: null };
        }
        var lineStart = lineBounds[needleLine];
        var lineEnd = lineBounds[needleLine + 1];
        if (lineStart === lineEnd) {
          return { source: null, line: null, column: null, name: null };
        }
        var low = lineStart - 1;
        var high = lineEnd;
        var last = state.lastFoundIndex;
        if (
          useCache &&
          last >= lineStart &&
          last < lineEnd &&
          data[last * 6 + 1] <= needleColumn
        ) {
          low = last - 1;
          for (var step = 1; last + step < lineEnd; step *= 2) {
            if (needleColumn - data[(last + step) * 6 + 1] < 0) {
              high = last + step;
              break;
            }
            low = last + step - 1;
          }
        }
        var mid, cmp;
        while (true) {
          mid = ((high - low) >>> 1) + low;
          cmp = needleColumn - data[mid * 6 + 1];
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
                ? high < lineEnd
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
              : low < lineStart
                ? -1
                : low;
          break;
        }
        if (index >= 0) {
          var foundCol = data[index * 6 + 1];
          while (index > lineStart && data[(index - 1) * 6 + 1] === foundCol) {
            --index;
          }
        }
      } else {
        index = searchGeneratedLineAndCol(
          state,
          needleLine,
          needleColumn,
          bias,
          useCache
        );
      }
    } else {
      index = searchGeneratedLineAndCol(
        state,
        needleLine,
        needleColumn,
        bias,
        useCache
      );
    }

    if (index >= 0) {
      if (useCache) {
        state.lastFoundIndex = index;
      }
      var resBase = index * 6;
      var src = data[resBase + 2];
      var source = null;
      if (src !== -1) {
        var absoluteSources = this._absoluteSources;
        if (
          this.sourceRoot === this._absoluteSourcesRoot &&
          src >= 0 &&
          src < absoluteSources.length
        ) {
          source = absoluteSources[src];
        } else {
          source = util.computeSourceURL(
            this.sourceRoot,
            this._sources.at(src),
            this._sourceMapURL
          );
        }
      }
      var nm = data[resBase + 5];
      var name = null;
      if (nm !== -1) {
        var namesArr = this._names._array;
        name = nm < namesArr.length ? namesArr[nm] : this._names.at(nm);
      }
      var ol = data[resBase + 3];
      return {
        source: source,
        line: ol === -1 ? null : ol,
        column: ol === -1 ? null : data[resBase + 4],
        name: name,
      };
    }

    return {
      source: null,
      line: null,
      column: null,
      name: null,
    };
  };
var originalPositionForBuiltIn =
  BasicSourceMapConsumer.prototype.originalPositionFor;

function usesOwnRows(consumer, state) {
  return (
    consumer.__generatedMappings === null ||
    consumer.__generatedMappings === state.generatedMappings
  );
}

/**
 * For SourceMapGenerator, which copies mappings from here without an object
 * per mapping. Returns the state with the parsed rows in `genSlab`, or null
 * when the public methods could answer differently from the rows: a method is
 * overridden, `sourceRoot` was reassigned or the mappings are kept as objects.
 *
 * The generator may come from another copy of source-map-js, so rename this
 * method when the layout of the rows changes.
 */
BasicSourceMapConsumer.prototype._rows = function SourceMapConsumer_rows() {
  var state = this._state;
  if (
    !state ||
    this.eachMapping !== eachMappingBuiltIn ||
    this.originalPositionFor !== originalPositionForBuiltIn ||
    this.sourceRoot !== this._absoluteSourcesRoot ||
    !usesOwnRows(this, state)
  ) {
    return null;
  }
  if (state.parsed === 0) {
    ensureParsed(this, state);
  }
  return state.parsed === 1 && state.fastIter && usesOwnRows(this, state)
    ? state
    : null;
};

/**
 * The index of the row originalPositionFor() answers from, or -1. Only for a
 * consumer whose _rows() isn't null, a line from 1 and a column from 0.
 */
BasicSourceMapConsumer.prototype._findRow = function SourceMapConsumer_findRow(
  aLine,
  aColumn
) {
  var state = this._state;
  if (state.count === 0) {
    return -1;
  }
  var bounds = state.lineBounds;
  if (bounds === null) {
    bounds = buildLineStartsColumnar(state);
  }
  var index;
  if (bounds === false) {
    index = searchGeneratedLineAndCol(
      state,
      aLine,
      aColumn,
      SourceMapConsumer.GREATEST_LOWER_BOUND,
      true
    );
    if (index >= 0) {
      state.lastFoundIndex = index;
    }
    return index;
  }
  if (aLine >= bounds.length - 1) {
    return -1;
  }
  var data = state.genSlab;
  var start = bounds[aLine];
  var end = bounds[aLine + 1];
  // The row at `low` is at or before the needle, the one at `high` is after.
  var low = start - 1;
  var high = end;
  var last = state.lastFoundIndex;
  if (last >= start && last < end && data[last * 6 + 1] <= aColumn) {
    low = last;
    for (var step = 1; last + step < end; step *= 2) {
      if (data[(last + step) * 6 + 1] > aColumn) {
        high = last + step;
        break;
      }
      low = last + step;
    }
  }
  while (high - low > 1) {
    var mid = (low + high) >>> 1;
    if (data[mid * 6 + 1] <= aColumn) {
      low = mid;
    } else {
      high = mid;
    }
  }
  if (low < start) {
    return -1;
  }
  // Of several rows at the same position, the first one answers.
  var column = data[low * 6 + 1];
  while (low > start && data[(low - 1) * 6 + 1] === column) {
    low--;
  }
  state.lastFoundIndex = low;
  return low;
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

function generatedPositionForObjects(
  consumer,
  source,
  originalLine,
  originalColumn,
  aArgs
) {
  var needle = {
    source: source,
    originalLine: originalLine,
    originalColumn: originalColumn,
  };
  var mappings = consumer._originalMappings;
  var index = consumer._findMapping(
    needle,
    mappings,
    'originalLine',
    'originalColumn',
    util.compareByOriginalPositions,
    aArgs.bias
  );

  if (index >= 0) {
    var found = mappings[index];
    if (found.source === needle.source) {
      return {
        line: found.generatedLine,
        column: found.generatedColumn,
        lastColumn:
          'lastGeneratedColumn' in found ? found.lastGeneratedColumn : null,
      };
    }
  }

  return {
    line: null,
    column: null,
    lastColumn: null,
  };
}

/**
 * Returns the generated line and column information for the original source,
 * line, and column positions provided.
 */
BasicSourceMapConsumer.prototype.generatedPositionFor =
  function SourceMapConsumer_generatedPositionFor(aArgs) {
    if (!('source' in aArgs)) {
      throw new Error('"source" is a required argument.');
    }
    var source = this._findSourceIndex(aArgs.source);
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

    var state = this._state;
    if (
      !state ||
      (this.__generatedMappings !== null &&
        this.__generatedMappings !== state.generatedMappings) ||
      (this.__originalMappings !== null &&
        this.__originalMappings !== state.originalMappings)
    ) {
      return generatedPositionForObjects(
        this,
        source,
        originalLine,
        originalColumn,
        aArgs
      );
    }
    if (state.parsed === 0) {
      ensureParsed(this, state);
    }
    if (state.parsed !== 1) {
      return generatedPositionForObjects(
        this,
        source,
        originalLine,
        originalColumn,
        aArgs
      );
    }
    if (!state.origBuilt) {
      buildOriginalIndex(state);
    }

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

    if (state.origCount === 0) {
      return { line: null, column: null, lastColumn: null };
    }

    var bySource = state.originalLineStarts;
    var intLine =
      state.lookupCacheable &&
      typeof originalLine === 'number' &&
      (originalLine | 0) === originalLine;
    if (intLine && bySource === null && ++state.reverseLookups >= 16) {
      bySource = state.originalLineStarts =
        buildOriginalLineStartsColumnar(state);
    }

    var sourceOffsets = state.sourceOffsets;
    if (source >= sourceOffsets.length - 1) {
      return { line: null, column: null, lastColumn: null };
    }
    var srcStart = sourceOffsets[source];
    var srcEnd = sourceOffsets[source + 1];
    if (srcStart === srcEnd) {
      return { line: null, column: null, lastColumn: null };
    }

    var data = state.origSlab;
    var low = srcStart - 1;
    var high = srcEnd;
    if (intLine && bySource !== null && bySource !== false) {
      var starts = bySource[source];
      if (starts !== undefined && originalLine < starts.length - 1) {
        low = starts[originalLine] - 1;
        high = starts[originalLine + 1];
      }
    }

    var index;
    if (high - low <= 1) {
      index =
        bias == SourceMapConsumer.LEAST_UPPER_BOUND
          ? high < srcEnd
            ? high
            : -1
          : low >= srcStart
            ? low
            : -1;
    } else {
      var mid, midBase, cmp;
      while (true) {
        mid = ((high - low) >>> 1) + low;
        midBase = mid * 5;
        cmp = originalLine - data[midBase + 2];
        if (cmp === 0) cmp = originalColumn - data[midBase + 3];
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
              ? high < srcEnd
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
            : low >= srcStart
              ? low
              : -1;
        break;
      }
    }

    if (index >= 0) {
      var resBase = index * 5;
      var foundLine = data[resBase + 2];
      var foundCol = data[resBase + 3];
      while (
        index > srcStart &&
        data[resBase - 3] === foundLine &&
        data[resBase - 2] === foundCol
      ) {
        --index;
        resBase -= 5;
      }
      var lastColumn = null;
      var lastGenCol = state.lastGenCol;
      if (lastGenCol !== null) {
        var lgc = lastGenCol[state.oGenIdx[index]];
        lastColumn = lgc === SPAN_INFINITY ? Infinity : lgc;
      }
      return {
        line: data[resBase],
        column: data[resBase + 1],
        lastColumn: lastColumn,
      };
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
  this._state = new ConsumerState();

  var lastOffset = {
    line: -1,
    column: 0,
  };
  var maxOffsetLine = 0;
  var ignoreList = [];
  var sourceCount = 0;
  this._sections = sections.map(function (s) {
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

    for (var i = 0; i < consumer.ignoreList.length; i++) {
      ignoreList.push(sourceCount + consumer.ignoreList[i]);
    }
    sourceCount += countSources(consumer);

    return {
      generatedOffset: {
        generatedLine: offsetLine + 1,
        generatedColumn: offsetColumn + 1,
      },
      consumer: consumer,
    };
  });

  this._maxOffsetLine = maxOffsetLine;
  this.ignoreList = ignoreList;
  this._sourceCount = sourceCount;
  if (file !== undefined) {
    this.file = typeof file === 'string' ? file : null;
  }
}

function countSources(aConsumer) {
  return aConsumer instanceof IndexedSourceMapConsumer
    ? aConsumer._sourceCount
    : aConsumer._absoluteSources.length;
}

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
IndexedSourceMapConsumer.prototype._version = 3;

Object.defineProperty(IndexedSourceMapConsumer.prototype, 'sources', {
  get: function () {
    var sources = [];
    for (var i = 0; i < this._sections.length; i++) {
      var sectionSources = this._sections[i].consumer.sources;
      for (var j = 0; j < sectionSources.length; j++) {
        sources.push(sectionSources[j]);
      }
    }
    return sources;
  },
});

IndexedSourceMapConsumer.prototype.originalPositionFor =
  function IndexedSourceMapConsumer_originalPositionFor(aArgs) {
    var needle = {
      generatedLine: util.getArg(aArgs, 'line'),
      generatedColumn: util.getArg(aArgs, 'column'),
    };

    var sectionIndex = binarySearch.search(
      needle,
      this._sections,
      function (needle, section) {
        var cmp = needle.generatedLine - section.generatedOffset.generatedLine;
        if (cmp) {
          return cmp;
        }
        return (
          needle.generatedColumn - (section.generatedOffset.generatedColumn - 1)
        );
      }
    );
    var section = this._sections[sectionIndex];

    if (!section) {
      return {
        source: null,
        line: null,
        column: null,
        name: null,
      };
    }

    return section.consumer.originalPositionFor({
      line: needle.generatedLine - (section.generatedOffset.generatedLine - 1),
      column:
        needle.generatedColumn -
        (section.generatedOffset.generatedLine === needle.generatedLine
          ? section.generatedOffset.generatedColumn - 1
          : 0),
      bias: aArgs.bias,
    });
  };

IndexedSourceMapConsumer.prototype.hasContentsOfAllSources =
  function IndexedSourceMapConsumer_hasContentsOfAllSources() {
    return this._sections.every(function (s) {
      return s.consumer.hasContentsOfAllSources();
    });
  };

IndexedSourceMapConsumer.prototype.sourceContentFor =
  function IndexedSourceMapConsumer_sourceContentFor(aSource, nullOnMissing) {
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
    if (error === null) {
      if (nullOnMissing || hasSource(this, aSource)) {
        return null;
      }
      throw new Error('"' + aSource + '" is not in the SourceMap.');
    }
    if (hasSource(this, aSource)) {
      return null;
    }
    throw error;
  };

function hasSource(aConsumer, aSource) {
  if (aConsumer instanceof IndexedSourceMapConsumer) {
    return aConsumer._sections.some(function (section) {
      return hasSource(section.consumer, aSource);
    });
  }
  try {
    return aConsumer._sourceContentIndex(aSource) >= 0;
  } catch (e) {
    return false;
  }
}

IndexedSourceMapConsumer.prototype._findSourceIndex = function (aSource) {
  this._generatedMappings;

  for (var i = 0; i < this._sections.length; i++) {
    var consumer = this._sections[i].consumer;
    var index = consumer._findSourceIndex(aSource);
    if (index === -1) {
      continue;
    }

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

IndexedSourceMapConsumer.prototype.generatedPositionFor =
  BasicSourceMapConsumer.prototype.generatedPositionFor;

IndexedSourceMapConsumer.prototype.computeColumnSpans =
  BasicSourceMapConsumer.prototype.computeColumnSpans;

IndexedSourceMapConsumer.prototype._parseMappings =
  function IndexedSourceMapConsumer_parseMappings(aStr, aSourceRoot) {
    var generatedMappings = [];
    var originalMappings = [];

    for (var i = 0; i < this._sections.length; i++) {
      var section = this._sections[i];
      var secConsumer = section.consumer;
      var secState = secConsumer._state;
      var offsetLine = section.generatedOffset.generatedLine - 1;
      var offsetCol = section.generatedOffset.generatedColumn - 1;

      if (
        secState &&
        (secConsumer.__generatedMappings === null ||
          secConsumer.__generatedMappings === secState.generatedMappings)
      ) {
        if (secState.parsed === 0) {
          ensureParsed(secConsumer, secState);
        }
        if (secState.parsed === 1 && secState.fastIter) {
          var secData = secState.genSlab;
          var secEnd = secState.count * 6;
          var secNamesArr = secConsumer._names._array;
          var secSourcesArr = secConsumer._sources._array;
          var mappedSources = new Int32Array(secSourcesArr.length);
          mappedSources.fill(-1);
          var mappedNames = new Int32Array(secNamesArr.length);
          mappedNames.fill(-1);

          for (var b = 0; b < secEnd; b += 6) {
            var rawSrc = secData[b + 2];
            var mappedSrc = null;
            if (rawSrc !== -1) {
              mappedSrc = mappedSources[rawSrc];
              if (mappedSrc === -1) {
                var url = util.computeSourceURL(
                  secConsumer.sourceRoot,
                  secSourcesArr[rawSrc],
                  this._sourceMapURL
                );
                this._sources.add(url);
                mappedSrc = this._sources.indexOf(url);
                mappedSources[rawSrc] = mappedSrc;
              }
            }

            var rawName = secData[b + 5];
            var mappedName = null;
            if (rawName !== -1) {
              mappedName = mappedNames[rawName];
              if (mappedName === -1) {
                var nmStr = secNamesArr[rawName];
                this._names.add(nmStr);
                mappedName = this._names.indexOf(nmStr);
                mappedNames[rawName] = mappedName;
              }
            }

            var gl = secData[b];
            var ol = secData[b + 3];
            var adjusted = {
              source: mappedSrc,
              generatedLine: gl + offsetLine,
              generatedColumn: secData[b + 1] + (gl === 1 ? offsetCol : 0),
              originalLine: ol === -1 ? null : ol,
              originalColumn: ol === -1 ? null : secData[b + 4],
              name: mappedName,
            };

            generatedMappings.push(adjusted);
            if (ol !== -1) {
              originalMappings.push(adjusted);
            }
          }
          continue;
        }
      }

      var sectionMappings = secConsumer._generatedMappings;
      var sectionNameCount = secConsumer._names.toArray().length;
      for (var j = 0; j < sectionMappings.length; j++) {
        var mapping = sectionMappings[j];

        var source = null;
        if (mapping.source !== null) {
          source = util.computeSourceURL(
            secConsumer.sourceRoot,
            secConsumer._sources.at(mapping.source),
            this._sourceMapURL
          );
          this._sources.add(source);
          source = this._sources.indexOf(source);
        }

        var name = null;
        if (
          mapping.name !== null &&
          mapping.name >= 0 &&
          mapping.name < sectionNameCount
        ) {
          name = secConsumer._names.at(mapping.name);
          this._names.add(name);
          name = this._names.indexOf(name);
        }

        var adjustedMapping = {
          source: source,
          generatedLine: mapping.generatedLine + offsetLine,
          generatedColumn:
            mapping.generatedColumn +
            (mapping.generatedLine === 1 ? offsetCol : 0),
          originalLine: mapping.originalLine,
          originalColumn: mapping.originalColumn,
          name: name,
        };

        generatedMappings.push(adjustedMapping);
        if (typeof adjustedMapping.originalLine === 'number') {
          originalMappings.push(adjustedMapping);
        }
      }
    }

    quickSort(generatedMappings, util.compareByGeneratedPositionsDeflated);
    quickSort(originalMappings, util.compareByOriginalPositions);

    if (this._state) {
      this._state.parsed = 2;
      this._state.generatedMappings = generatedMappings;
      this._state.originalMappings = originalMappings;
    }
    trySetProperty(this, '__generatedMappings', generatedMappings);
    trySetProperty(this, '__originalMappings', originalMappings);
  };

exports.IndexedSourceMapConsumer = IndexedSourceMapConsumer;
