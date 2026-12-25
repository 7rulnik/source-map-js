/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var util = require('./util');
var ArraySet = require('./array-set').ArraySet;
var MappingList = require('./mapping-list').MappingList;

var has = Object.prototype.hasOwnProperty;
var hasNativeMap = typeof Map !== 'undefined';

// _serializeMappings() writes the mappings as character codes into a buffer
// of this many bytes, and turns it into a string when it is nearly full.
var BUFFER_SIZE = 16384;
// What one mapping can write at most: 64 ';' and five VLQ values of 7 digits
// each, 99 bytes. A typed array silently ignores writes past its end, so a
// smaller reserve would drop output without any error.
var BUFFER_RESERVE = 128;

// Reusable scratch buffer for non-reentrant columnar serialization.
var SHARED_BUFFER = new Uint8Array(BUFFER_SIZE);

// Character code of each base 64 digit.
var BASE64_CHAR_CODES = new Uint8Array(64);
(function () {
  var chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (var i = 0; i < chars.length; i++) {
    BASE64_CHAR_CODES[i] = chars.charCodeAt(i);
  }
})();

// Precomputed single-byte Base64 VLQ character codes for deltas in [-15, 15],
// indexed by `delta + 15`.
var SINGLE_VLQ = new Uint8Array(32);
(function () {
  for (var v = -15; v <= 15; v++) {
    var vlq = v < 0 ? (-v << 1) + 1 : v << 1;
    SINGLE_VLQ[v + 15] = BASE64_CHAR_CODES[vlq];
  }
})();

var textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

// The first `length` bytes of `bytes`, all ASCII, as a string.
function decodeBytes(bytes, length) {
  if (textDecoder !== null) {
    return textDecoder.decode(bytes.subarray(0, length));
  }
  var result = '';
  for (var i = 0; i < length; i += 8192) {
    result += String.fromCharCode.apply(
      null,
      bytes.subarray(i, Math.min(i + 8192, length))
    );
  }
  return result;
}

// Writes base64VLQ.encode(aValue) into aBuffer at aPos, with the same
// arithmetic, and returns the position after it.
function writeVLQ(aBuffer, aPos, aValue) {
  var vlq = aValue < 0 ? (-aValue << 1) + 1 : (aValue << 1) + 0;
  var digit;
  do {
    digit = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) {
      digit |= 32;
    }
    aBuffer[aPos++] = BASE64_CHAR_CODES[digit];
  } while (vlq > 0);
  return aPos;
}

function getCachedString(cache, key) {
  if (hasNativeMap) {
    return cache.get(key);
  }
  var setKey = util.toSetString(key);
  return has.call(cache, setKey) ? cache[setKey] : undefined;
}

function setCachedString(cache, key, value) {
  if (hasNativeMap) {
    cache.set(key, value);
  } else {
    cache[util.toSetString(key)] = value;
  }
}

/**
 * An instance of the SourceMapGenerator represents a source map which is
 * being built incrementally. You may pass an object with the following
 * properties:
 *
 *   - file: The filename of the generated source.
 *   - sourceRoot: A root for all relative URLs in this source map.
 */
function SourceMapGenerator(aArgs) {
  if (!aArgs) {
    aArgs = {};
  }
  this._file = util.getArg(aArgs, 'file', null);
  this._sourceRoot = util.getArg(aArgs, 'sourceRoot', null);
  this._skipValidation = util.getArg(aArgs, 'skipValidation', false);
  this._ignoreInvalidMapping = util.getArg(
    aArgs,
    'ignoreInvalidMapping',
    false
  );
  this._sources = new ArraySet();
  this._names = new ArraySet();
  this._mappings = new MappingList(this);
  this._sourcesContents = null;
  this._ignoredSources = null;
  // Set by SourceMapGenerator.fromSourceMap().
  this._fromSourceMapContents = null;
  // The source and name addMapping() last added, their indices, and the sets
  // they were added to.
  this._lastSource = null;
  this._lastSourceIdx = -1;
  this._lastSourceSet = null;
  this._lastName = null;
  this._lastNameIdx = -1;
  this._lastNameSet = null;
}

SourceMapGenerator.prototype._version = 3;

/**
 * Copy the mappings of a consumer into a new generator without an object per
 * mapping. Returns false, having added nothing, when they have to go through
 * eachMapping() and addMapping().
 */
function copyRows(generator, consumer, sourceRoot) {
  // Not on an IndexedSourceMapConsumer, or one from another version or library.
  var state = typeof consumer._rows === 'function' ? consumer._rows() : null;
  if (state === null) {
    return false;
  }

  var sources = [];
  for (var s = 0; s <= state.maxSource; s++) {
    var source = consumer._absoluteSources[s];
    if (sourceRoot != null) {
      source = util.relative(sourceRoot, source);
    }
    // addMapping() rejects a mapping with an empty source.
    if (typeof source !== 'string' || source.length === 0) {
      return false;
    }
    sources.push(source);
  }

  var names = consumer._names._array;
  // The generator's index of each of the consumer's sources and names.
  var sourceIndices = new Int32Array(state.maxSource + 1).fill(-1);
  var nameIndices = new Int32Array(state.maxName + 1).fill(-1);
  var mappings = generator._mappings;
  var rows = state.genSlab;
  for (var pos = 0, end = state.count * 6; pos < end; pos += 6) {
    var from = rows[pos + 2];
    if (from === -1) {
      mappings._addColumnar(rows[pos], rows[pos + 1], -1, -1, -1, -1);
      continue;
    }
    var sourceIdx = sourceIndices[from];
    if (sourceIdx === -1) {
      sourceIdx = generator._sources._intern(sources[from]);
      sourceIndices[from] = sourceIdx;
    }
    var name = rows[pos + 5];
    var nameIdx = -1;
    if (name !== -1) {
      nameIdx = nameIndices[name];
      if (nameIdx === -1) {
        nameIdx = generator._names._intern(names[name]);
        nameIndices[name] = nameIdx;
      }
    }
    mappings._addColumnar(
      rows[pos],
      rows[pos + 1],
      rows[pos + 3] - 1,
      rows[pos + 4],
      sourceIdx,
      nameIdx
    );
  }
  return true;
}

function copyMappings(generator, aSourceMapConsumer, sourceRoot) {
  // util.relative(sourceRoot, source) of each source seen so far.
  var relativeSources = hasNativeMap ? new Map() : Object.create(null);
  var lastRawSource = null;
  var lastRelSource = null;
  var unmappedGen = { line: 0, column: 0 };
  var unmappedArg = { generated: unmappedGen };
  var mappedGen = { line: 0, column: 0 };
  var mappedOrig = { line: 0, column: 0 };
  var mappedArg = {
    generated: mappedGen,
    source: null,
    original: mappedOrig,
    name: null,
  };

  aSourceMapConsumer.eachMapping(function (mapping) {
    if (mapping.source == null) {
      unmappedGen.line = mapping.generatedLine;
      unmappedGen.column = mapping.generatedColumn;
      generator.addMapping(unmappedArg);
      return;
    }

    var relSource;
    if (mapping.source === lastRawSource) {
      relSource = lastRelSource;
    } else {
      if (sourceRoot != null) {
        relSource = getCachedString(relativeSources, mapping.source);
        if (relSource === undefined) {
          relSource = util.relative(sourceRoot, mapping.source);
          setCachedString(relativeSources, mapping.source, relSource);
        }
      } else {
        relSource = mapping.source;
      }
      lastRawSource = mapping.source;
      lastRelSource = relSource;
    }

    mappedGen.line = mapping.generatedLine;
    mappedGen.column = mapping.generatedColumn;
    mappedOrig.line = mapping.originalLine;
    mappedOrig.column = mapping.originalColumn;
    mappedArg.source = relSource;
    mappedArg.name = mapping.name;
    generator.addMapping(mappedArg);
  });
}

/**
 * Creates a new SourceMapGenerator based on a SourceMapConsumer
 *
 * @param aSourceMapConsumer The SourceMap.
 */
SourceMapGenerator.fromSourceMap = function SourceMapGenerator_fromSourceMap(
  aSourceMapConsumer,
  generatorOps
) {
  var sourceRoot = aSourceMapConsumer.sourceRoot;
  var generator = new SourceMapGenerator(
    Object.assign(generatorOps || {}, {
      file: aSourceMapConsumer.file,
      sourceRoot: sourceRoot,
    })
  );
  if (!copyRows(generator, aSourceMapConsumer, sourceRoot)) {
    copyMappings(generator, aSourceMapConsumer, sourceRoot);
  }
  // A consumer from a version of source-map-js before ignoreList, or from
  // another library, may have no ignoreList.
  var isIgnored = [];
  (aSourceMapConsumer.ignoreList || []).forEach(function (index) {
    isIgnored[index] = true;
  });
  var contents = Object.create(null);
  aSourceMapConsumer.sources.forEach(function (sourceFile, index) {
    var sourceRelative = sourceFile;
    // An IndexedSourceMapConsumer has no sourceRoot: it's undefined.
    if (sourceRoot != null) {
      sourceRelative = util.relative(sourceRoot, sourceFile);
    }

    generator._sources._intern(sourceRelative);

    // Every source is in the map, so null only means it has no content.
    // IndexedSourceMapConsumer throws for that unless asked for null.
    var content = aSourceMapConsumer.sourceContentFor(sourceFile, true);
    if (content != null) {
      generator.setSourceContent(sourceFile, content);
    }

    if (isIgnored[index]) {
      generator._setIgnored(sourceRelative);
    }

    if (sourceRoot != null) {
      var key = util.toSetString(sourceRelative);
      if (content != null || !has.call(contents, key)) {
        contents[key] = content == null ? null : content;
      }
    }
  });
  // setSourceContent() stores content under the source made relative to the
  // sourceRoot, and toJSON() makes each source relative to it to look the
  // content up. The sources here are relative to it already, so making one
  // relative again can turn it into another: with sourceRoot "src",
  // src/vendor.js into vendor.js. toJSON() looks up each source's content
  // here first, by its exact name. setSourceContent() and applySourceMap()
  // drop this, so that later changes work as they always have.
  if (sourceRoot != null) {
    generator._fromSourceMapContents = contents;
  }
  return generator;
};

/**
 * Add a single mapping from original source line and column to the generated
 * source's line and column for this source map being created. The mapping
 * object should have the following properties:
 *
 *   - generated: An object with the generated line and column positions.
 *   - original: An object with the original line and column positions.
 *   - source: The original source file (relative to the sourceRoot).
 *   - name: An optional original token name for this mapping.
 */
SourceMapGenerator.prototype.addMapping =
  function SourceMapGenerator_addMapping(aArgs) {
    var mappings = this._mappings;
    if (
      !mappings._objectMode &&
      mappings._owner === this &&
      mappings._sourcesSet === this._sources &&
      mappings._namesSet === this._names &&
      aArgs !== null &&
      typeof aArgs === 'object'
    ) {
      var generated = aArgs.generated;
      if (typeof generated === 'object' && generated !== null) {
        var genLine = generated.line;
        var genCol = generated.column;
        if (
          typeof genLine === 'number' &&
          (genLine | 0) === genLine &&
          genLine > 0 &&
          typeof genCol === 'number' &&
          (genCol | 0) === genCol &&
          genCol >= 0
        ) {
          var original = aArgs.original;
          var source = aArgs.source;
          var name = aArgs.name;
          if (
            typeof original === 'object' &&
            original !== null &&
            typeof source === 'string' &&
            source.length > 0
          ) {
            var origLine = original.line;
            var origCol = original.column;
            if (typeof origLine === 'number' && typeof origCol === 'number') {
              var origLine0 = origLine - 1;
              if (
                (origLine0 | 0) === origLine0 &&
                origLine0 >= 0 &&
                (origCol | 0) === origCol &&
                origCol >= 0
              ) {
                var sourceIdx;
                if (
                  source === this._lastSource &&
                  this._sources === this._lastSourceSet
                ) {
                  sourceIdx = this._lastSourceIdx;
                } else {
                  sourceIdx = this._sources._intern(source);
                  this._lastSource = source;
                  this._lastSourceIdx = sourceIdx;
                  this._lastSourceSet = this._sources;
                }

                var nameIdx = -1;
                if (name != null) {
                  if (typeof name !== 'string') {
                    name = String(name);
                  }
                  if (
                    name === this._lastName &&
                    this._names === this._lastNameSet
                  ) {
                    nameIdx = this._lastNameIdx;
                  } else {
                    nameIdx = this._names._intern(name);
                    this._lastName = name;
                    this._lastNameIdx = nameIdx;
                    this._lastNameSet = this._names;
                  }
                }

                mappings._addColumnar(
                  genLine,
                  genCol,
                  origLine0,
                  origCol,
                  sourceIdx,
                  nameIdx
                );
                return;
              }
            }
          } else if (original == null && source == null && name == null) {
            mappings._addColumnar(genLine, genCol, -1, -1, -1, -1);
            return;
          }
        }
      }
    }

    this._addMappingSlow(aArgs);
  };

SourceMapGenerator.prototype._addMappingSlow =
  function SourceMapGenerator_addMappingSlow(aArgs) {
    // util.getArg(), inlined: the same check and error for a missing
    // generated, and an explicit undefined stays undefined.
    if (!('generated' in aArgs)) {
      throw new Error('"generated" is a required argument.');
    }
    var generated = aArgs.generated;
    var original = 'original' in aArgs ? aArgs.original : null;
    var source = 'source' in aArgs ? aArgs.source : null;
    var name = 'name' in aArgs ? aArgs.name : null;

    if (!this._skipValidation) {
      if (this._validateMapping(generated, original, source, name) === false) {
        return;
      }
    }

    if (source != null) {
      source = String(source);
      // Skip the lookup when the source is the one last added to this same
      // set: applySourceMap() replaces this._sources, and so can other code.
      if (
        source !== this._lastSource ||
        this._sources !== this._lastSourceSet
      ) {
        this._lastSourceIdx = this._sources._intern(source);
        this._lastSource = source;
        this._lastSourceSet = this._sources;
      }
    }

    if (name != null) {
      name = String(name);
      if (name !== this._lastName || this._names !== this._lastNameSet) {
        this._lastNameIdx = this._names._intern(name);
        this._lastName = name;
        this._lastNameSet = this._names;
      }
    }

    this._mappings.add({
      generatedLine: generated.line,
      generatedColumn: generated.column,
      originalLine: original != null && original.line,
      originalColumn: original != null && original.column,
      source: source,
      name: name,
    });
  };

/**
 * Set the source content for a source file.
 */
SourceMapGenerator.prototype.setSourceContent =
  function SourceMapGenerator_setSourceContent(aSourceFile, aSourceContent) {
    this._fromSourceMapContents = null;
    var source = aSourceFile;
    if (this._sourceRoot != null) {
      source = util.relative(this._sourceRoot, source);
    }

    if (aSourceContent != null) {
      // Add the source content to the _sourcesContents map.
      // Create a new _sourcesContents map if the property is null.
      if (!this._sourcesContents) {
        this._sourcesContents = Object.create(null);
      }
      this._sourcesContents[util.toSetString(source)] = aSourceContent;
    } else if (this._sourcesContents) {
      // Remove the source file from the _sourcesContents map.
      // If the _sourcesContents map is empty, set the property to null.
      delete this._sourcesContents[util.toSetString(source)];
      if (Object.keys(this._sourcesContents).length === 0) {
        this._sourcesContents = null;
      }
    }
  };

/**
 * Mark a source as third-party code, for the `ignoreList` field. aSource is
 * the name as the generator stores it in `sources`, already relative to the
 * sourceRoot. Applying the sourceRoot again could turn it into another
 * source's name.
 */
SourceMapGenerator.prototype._setIgnored =
  function SourceMapGenerator_setIgnored(aSource) {
    if (!this._ignoredSources) {
      this._ignoredSources = Object.create(null);
    }
    this._ignoredSources[util.toSetString(aSource)] = true;
  };

/**
 * Applies the mappings of a sub-source-map for a specific source file to the
 * source map being generated. Each mapping to the supplied source file is
 * rewritten using the supplied source map. Note: The resolution for the
 * resulting mappings is the minimium of this map and the supplied map.
 *
 * @param aSourceMapConsumer The source map to be applied.
 * @param aSourceFile Optional. The filename of the source file.
 *        If omitted, SourceMapConsumer's file property will be used.
 * @param aSourceMapPath Optional. The dirname of the path to the source map
 *        to be applied. If relative, it is relative to the SourceMapConsumer.
 *        This parameter is needed when the two source maps aren't in the same
 *        directory, and the source map to be applied contains relative source
 *        paths. If so, those relative source paths need to be rewritten
 *        relative to the SourceMapGenerator.
 */
SourceMapGenerator.prototype.applySourceMap =
  function SourceMapGenerator_applySourceMap(
    aSourceMapConsumer,
    aSourceFile,
    aSourceMapPath
  ) {
    this._fromSourceMapContents = null;
    var sourceFile = aSourceFile;
    // If aSourceFile is omitted, we will use the file property of the SourceMap
    if (aSourceFile == null) {
      if (aSourceMapConsumer.file == null) {
        throw new Error(
          'SourceMapGenerator.prototype.applySourceMap requires either an explicit source file, ' +
            'or the source map\'s "file" property. Both were omitted.'
        );
      }
      sourceFile = aSourceMapConsumer.file;
    }
    var sourceRoot = this._sourceRoot;
    // Make "sourceFile" relative if an absolute Url is passed.
    if (sourceRoot != null) {
      sourceFile = util.relative(sourceRoot, sourceFile);
    }
    // Applying the SourceMap can add and remove items from the sources and
    // the names array.
    var newSources = new ArraySet();
    var newNames = new ArraySet();
    // The rewritten source for each original.source seen so far.
    var rewrittenSources = hasNativeMap ? new Map() : Object.create(null);

    var mappings = this._mappings;
    if (
      !mappings._objectMode &&
      mappings._owner === this &&
      mappings._sourcesSet === this._sources &&
      mappings._namesSet === this._names
    ) {
      this._applySourceMapColumnar(
        mappings,
        aSourceMapConsumer,
        sourceFile,
        aSourceMapPath,
        sourceRoot,
        newSources,
        newNames,
        rewrittenSources
      );
    } else {
      this._applySourceMapObjects(
        aSourceMapConsumer,
        sourceFile,
        aSourceMapPath,
        sourceRoot,
        newSources,
        newNames,
        rewrittenSources,
        0
      );
    }

    this._sources = newSources;
    this._names = newNames;
    this._lastSource = null;
    this._lastSourceIdx = -1;
    this._lastSourceSet = null;
    this._lastName = null;
    this._lastNameIdx = -1;
    this._lastNameSet = null;

    // Copy sourcesContents of applied map.
    aSourceMapConsumer.sources.forEach(function (sourceFile) {
      // Every source is in the map, so null only means it has no content.
      // IndexedSourceMapConsumer throws for that unless asked for null.
      var content = aSourceMapConsumer.sourceContentFor(sourceFile, true);
      if (content != null) {
        if (aSourceMapPath != null) {
          sourceFile = util.join(aSourceMapPath, sourceFile);
        }
        if (sourceRoot != null) {
          sourceFile = util.relative(sourceRoot, sourceFile);
        }
        this.setSourceContent(sourceFile, content);
      }
    }, this);
  };

SourceMapGenerator.prototype._applySourceMapColumnar =
  function SourceMapGenerator_applySourceMapColumnar(
    mappings,
    aSourceMapConsumer,
    sourceFile,
    aSourceMapPath,
    sourceRoot,
    newSources,
    newNames,
    rewrittenSources
  ) {
    var len = mappings._length;
    if (len === 0) {
      mappings._sourcesSet = newSources;
      mappings._namesSet = newNames;
      return;
    }
    mappings._syncChunkLen();
    var chunks = mappings._chunks;
    var numChunks = chunks.length;

    var oldSourcesArray = this._sources._array;
    var oldNamesArray = this._names._array;
    var targetSourceIdx = this._sources._getIndex(sourceFile);
    var remappedOldSources = new Int32Array(oldSourcesArray.length).fill(-1);
    var remappedOldNames = new Int32Array(oldNamesArray.length).fill(-1);

    // With the consumer's rows, a lookup needs no query and no result object.
    var state =
      targetSourceIdx >= 0 && typeof aSourceMapConsumer._rows === 'function'
        ? aSourceMapConsumer._rows()
        : null;
    var rows = null;
    var rowSources = null;
    var rowNames = null;
    if (state !== null) {
      rows = state.genSlab;
      // The new index of each of the consumer's sources and names.
      rowSources = new Int32Array(state.maxSource + 1).fill(-1);
      rowNames = new Int32Array(state.maxName + 1).fill(-1);
    }

    var reuseQuery = typeof aSourceMapConsumer._parseMappings === 'function';
    var sharedQuery = { line: 0, column: 0 };

    var lastOrigSource = null;
    var lastRewrittenIdx = -1;
    var lastOrigName = null;
    var lastNewNameIdx = -1;
    var flatIndex = 0;

    for (var c = 0; c < numChunks; c++) {
      var chunk = chunks[c];
      var cLen = chunk.len;
      var sourceIndices = chunk.sourceIndices;
      var nameIndices = chunk.nameIndices;
      var origLines = chunk.origLines;
      var origCols = chunk.origCols;

      for (var i = 0; i < cLen; i++, flatIndex++) {
        var sIdx = sourceIndices[i];
        var nIdx = nameIndices[i];

        var isTarget = targetSourceIdx >= 0 && sIdx === targetSourceIdx;

        if (isTarget && rows !== null) {
          var row =
            aSourceMapConsumer._findRow(origLines[i] + 1, origCols[i]) * 6;
          var rowSource = row < 0 ? -1 : rows[row + 2];
          if (rowSource === -1) {
            isTarget = false;
          } else {
            var rowSourceIdx = rowSources[rowSource];
            if (rowSourceIdx === -1) {
              var newSource = aSourceMapConsumer._absoluteSources[rowSource];
              if (aSourceMapPath != null) {
                newSource = util.join(aSourceMapPath, newSource);
              }
              if (sourceRoot != null) {
                newSource = util.relative(sourceRoot, newSource);
              }
              if (typeof newSource === 'string' && newSource.length > 0) {
                rowSourceIdx = newSources._intern(newSource);
                rowSources[rowSource] = rowSourceIdx;
              } else {
                // Leave this mapping and the rest to the code below.
                rows = null;
              }
            }
            if (rowSourceIdx !== -1) {
              sourceIndices[i] = rowSourceIdx;
              origLines[i] = rows[row + 3] - 1;
              origCols[i] = rows[row + 4];
              var rowName = rows[row + 5];
              if (rowName !== -1) {
                var rowNameIdx = rowNames[rowName];
                if (rowNameIdx === -1) {
                  rowNameIdx = newNames._intern(
                    aSourceMapConsumer._names._array[rowName]
                  );
                  rowNames[rowName] = rowNameIdx;
                }
                nameIndices[i] = rowNameIdx;
              } else if (nIdx >= 0) {
                var keptNameIdx = remappedOldNames[nIdx];
                if (keptNameIdx === -1) {
                  keptNameIdx = newNames._intern(oldNamesArray[nIdx]);
                  remappedOldNames[nIdx] = keptNameIdx;
                }
                nameIndices[i] = keptNameIdx;
              }
              continue;
            }
          }
        }

        if (isTarget) {
          var query;
          if (reuseQuery) {
            sharedQuery.line = origLines[i] + 1;
            sharedQuery.column = origCols[i];
            query = sharedQuery;
          } else {
            query = { line: origLines[i] + 1, column: origCols[i] };
          }

          var original = aSourceMapConsumer.originalPositionFor(query);
          if (original.source != null) {
            var rewritten;
            var newSIdx = -1;
            if (original.source === lastOrigSource && lastRewrittenIdx >= 0) {
              newSIdx = lastRewrittenIdx;
            } else {
              rewritten = getCachedString(rewrittenSources, original.source);
              if (rewritten === undefined) {
                rewritten = original.source;
                if (aSourceMapPath != null) {
                  rewritten = util.join(aSourceMapPath, rewritten);
                }
                if (sourceRoot != null) {
                  rewritten = util.relative(sourceRoot, rewritten);
                }
                setCachedString(rewrittenSources, original.source, rewritten);
              }
            }

            var newOrigLine = original.line;
            var newOrigCol = original.column;
            var newOrigLine0 =
              typeof newOrigLine === 'number' ? newOrigLine - 1 : -1;
            if (
              (newSIdx >= 0 ||
                (typeof rewritten === 'string' && rewritten.length > 0)) &&
              typeof newOrigCol === 'number' &&
              (newOrigLine0 | 0) === newOrigLine0 &&
              newOrigLine0 >= 0 &&
              (newOrigCol | 0) === newOrigCol &&
              newOrigCol >= 0
            ) {
              if (newSIdx < 0) {
                newSIdx = newSources._intern(rewritten);
                lastOrigSource = original.source;
                lastRewrittenIdx = newSIdx;
              }
              sourceIndices[i] = newSIdx;
              origLines[i] = newOrigLine0;
              origCols[i] = newOrigCol;

              if (original.name != null) {
                var origName =
                  typeof original.name === 'string'
                    ? original.name
                    : String(original.name);
                if (origName === lastOrigName) {
                  nameIndices[i] = lastNewNameIdx;
                } else {
                  var newNIdx = newNames._intern(origName);
                  lastOrigName = origName;
                  lastNewNameIdx = newNIdx;
                  nameIndices[i] = newNIdx;
                }
              } else if (nIdx >= 0) {
                var mappedOldN = remappedOldNames[nIdx];
                if (mappedOldN === -1) {
                  mappedOldN = newNames._intern(oldNamesArray[nIdx]);
                  remappedOldNames[nIdx] = mappedOldN;
                }
                nameIndices[i] = mappedOldN;
              }
              continue;
            }

            // Fallback if consumer returned non-Int32 or empty rewritten source:
            // materialize 0..flatIndex-1 using newSources/newNames and
            // flatIndex..len-1 using oldSourcesArray/oldNamesArray, then finish
            // from flatIndex in object mode.
            var arr = new Array(len);
            var outIdx = 0;
            for (var ck = 0; ck < numChunks; ck++) {
              var mChunk = chunks[ck];
              var mLen = mChunk.len;
              for (var j = 0; j < mLen; j++, outIdx++) {
                var sj = mChunk.sourceIndices[j];
                var nj = mChunk.nameIndices[j];
                var sArr =
                  outIdx < flatIndex ? newSources._array : oldSourcesArray;
                var nArr = outIdx < flatIndex ? newNames._array : oldNamesArray;
                arr[outIdx] = {
                  generatedLine: mChunk.genLines[j],
                  generatedColumn: mChunk.genCols[j],
                  originalLine: sj >= 0 ? mChunk.origLines[j] + 1 : false,
                  originalColumn: sj >= 0 ? mChunk.origCols[j] : false,
                  source: sj >= 0 ? sArr[sj] : null,
                  name: nj >= 0 ? nArr[nj] : null,
                };
              }
            }
            mappings._clearColumnar();
            mappings._array = arr;
            mappings._last = arr[mappings._lastIndex];
            this._applySourceMapObjects(
              aSourceMapConsumer,
              sourceFile,
              aSourceMapPath,
              sourceRoot,
              newSources,
              newNames,
              rewrittenSources,
              flatIndex
            );
            return;
          }
        }

        if (sIdx >= 0) {
          var mappedOldS = remappedOldSources[sIdx];
          if (mappedOldS === -1) {
            mappedOldS = newSources._intern(oldSourcesArray[sIdx]);
            remappedOldSources[sIdx] = mappedOldS;
          }
          sourceIndices[i] = mappedOldS;
        }

        if (nIdx >= 0) {
          var mappedOldName = remappedOldNames[nIdx];
          if (mappedOldName === -1) {
            mappedOldName = newNames._intern(oldNamesArray[nIdx]);
            remappedOldNames[nIdx] = mappedOldName;
          }
          nameIndices[i] = mappedOldName;
        }
      }
    }

    mappings._sourcesSet = newSources;
    mappings._namesSet = newNames;
  };

SourceMapGenerator.prototype._applySourceMapObjects =
  function SourceMapGenerator_applySourceMapObjects(
    aSourceMapConsumer,
    sourceFile,
    aSourceMapPath,
    sourceRoot,
    newSources,
    newNames,
    rewrittenSources,
    startIndex
  ) {
    var applyMapping = function (mapping) {
      if (mapping.source === sourceFile && mapping.originalLine != null) {
        var original = aSourceMapConsumer.originalPositionFor({
          line: mapping.originalLine,
          column: mapping.originalColumn,
        });
        if (original.source != null) {
          var rewritten = getCachedString(rewrittenSources, original.source);
          if (rewritten === undefined) {
            rewritten = original.source;
            if (aSourceMapPath != null) {
              rewritten = util.join(aSourceMapPath, rewritten);
            }
            if (sourceRoot != null) {
              rewritten = util.relative(sourceRoot, rewritten);
            }
            setCachedString(rewrittenSources, original.source, rewritten);
          }
          mapping.source = rewritten;
          mapping.originalLine = original.line;
          mapping.originalColumn = original.column;
          if (original.name != null) {
            mapping.name = original.name;
          }
        }
      }

      var source = mapping.source;
      if (source != null) {
        newSources._intern(source);
      }

      var name = mapping.name;
      if (name != null) {
        newNames._intern(name);
      }
    };

    if (startIndex > 0) {
      var arr = this._mappings._array;
      for (var i = startIndex; i < arr.length; i++) {
        applyMapping(arr[i]);
      }
    } else {
      this._mappings.unsortedForEach(applyMapping, this);
    }
  };

/**
 * A mapping can have one of the three levels of data:
 *
 *   1. Just the generated position.
 *   2. The Generated position, original position, and original source.
 *   3. Generated and original position, original source, as well as a name
 *      token.
 *
 * To maintain consistency, we validate that any new mapping being added falls
 * in to one of these categories.
 */
SourceMapGenerator.prototype._validateMapping =
  function SourceMapGenerator_validateMapping(
    aGenerated,
    aOriginal,
    aSource,
    aName
  ) {
    // When aOriginal is truthy but has empty values for .line and .column,
    // it is most likely a programmer error. In this case we throw a very
    // specific error message to try to guide them the right way.
    // For example: https://github.com/Polymer/polymer-bundler/pull/519
    if (
      aOriginal &&
      typeof aOriginal.line !== 'number' &&
      typeof aOriginal.column !== 'number'
    ) {
      var message =
        'original.line and original.column are not numbers -- you probably meant to omit ' +
        'the original mapping entirely and only map the generated position. If so, pass ' +
        'null for the original mapping instead of an object with empty or null values.';

      if (this._ignoreInvalidMapping) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn(message);
        }
        return false;
      } else {
        throw new Error(message);
      }
    }

    if (
      aGenerated &&
      'line' in aGenerated &&
      'column' in aGenerated &&
      aGenerated.line > 0 &&
      aGenerated.column >= 0 &&
      !aOriginal &&
      !aSource &&
      !aName
    ) {
      // Case 1.
      return;
    } else if (
      aGenerated &&
      'line' in aGenerated &&
      'column' in aGenerated &&
      aOriginal &&
      'line' in aOriginal &&
      'column' in aOriginal &&
      aGenerated.line > 0 &&
      aGenerated.column >= 0 &&
      aOriginal.line > 0 &&
      aOriginal.column >= 0 &&
      aSource
    ) {
      // Cases 2 and 3.
      return;
    } else {
      var message =
        'Invalid mapping: ' +
        JSON.stringify({
          generated: aGenerated,
          source: aSource,
          original: aOriginal,
          name: aName,
        });

      if (this._ignoreInvalidMapping) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn(message);
        }
        return false;
      } else {
        throw new Error(message);
      }
    }
  };

/**
 * Serialize the accumulated mappings in to the stream of base 64 VLQs
 * specified by the source map format.
 */
SourceMapGenerator.prototype._serializeMappings =
  function SourceMapGenerator_serializeMappings() {
    var mappingList = this._mappings;
    if (
      !mappingList._objectMode &&
      mappingList._owner === this &&
      mappingList._sourcesSet === this._sources &&
      mappingList._namesSet === this._names
    ) {
      return this._serializeColumnarMappings(mappingList);
    }

    var previousGeneratedColumn = 0;
    var previousGeneratedLine = 1;
    var previousOriginalColumn = 0;
    var previousOriginalLine = 0;
    var previousName = 0;
    var previousSource = 0;
    var result = '';
    var mapping;
    var nameIdx;
    var sourceIdx;
    // The last source and name looked up, and their indices: neighboring
    // mappings usually share them. null never matches, because only
    // non-null sources and names are looked up.
    var lastSource = null;
    var lastSourceIdx = 0;
    var lastName = null;
    var lastNameIdx = 0;
    var buffer = new Uint8Array(BUFFER_SIZE);
    var pos = 0;

    var mappings = mappingList.toArray();
    for (var i = 0, len = mappings.length; i < len; i++) {
      mapping = mappings[i];

      if (BUFFER_SIZE - pos < BUFFER_RESERVE) {
        result += decodeBytes(buffer, pos);
        pos = 0;
      }

      if (mapping.generatedLine !== previousGeneratedLine) {
        previousGeneratedColumn = 0;
        var lineDelta = mapping.generatedLine - previousGeneratedLine;
        if (
          lineDelta >= 1 &&
          lineDelta <= 64 &&
          Math.floor(lineDelta) === lineDelta
        ) {
          for (var k = 0; k < lineDelta; k++) {
            buffer[pos++] = 59; // ';'
          }
        } else {
          result += decodeBytes(buffer, pos);
          pos = 0;
          // One ';' per skipped line. Build large gaps with a single flat
          // string: appending ';' one by one creates a rope node per line, which
          // can exhaust the heap for a big gap (CVE-2026-93749).
          result += lineDelta === 1 ? ';' : ';'.repeat(lineDelta);
        }
        previousGeneratedLine = mapping.generatedLine;
      } else {
        if (i > 0) {
          if (
            !util.compareByGeneratedPositionsInflated(mapping, mappings[i - 1])
          ) {
            continue;
          }
          buffer[pos++] = 44; // ','
        }
      }

      pos = writeVLQ(
        buffer,
        pos,
        mapping.generatedColumn - previousGeneratedColumn
      );
      previousGeneratedColumn = mapping.generatedColumn;

      if (mapping.source != null) {
        if (mapping.source !== lastSource) {
          lastSourceIdx = this._sources.indexOf(mapping.source);
          lastSource = mapping.source;
        }
        sourceIdx = lastSourceIdx;
        pos = writeVLQ(buffer, pos, sourceIdx - previousSource);
        previousSource = sourceIdx;

        // lines are stored 0-based in SourceMap spec version 3
        pos = writeVLQ(
          buffer,
          pos,
          mapping.originalLine - 1 - previousOriginalLine
        );
        previousOriginalLine = mapping.originalLine - 1;

        pos = writeVLQ(
          buffer,
          pos,
          mapping.originalColumn - previousOriginalColumn
        );
        previousOriginalColumn = mapping.originalColumn;

        if (mapping.name != null) {
          if (mapping.name !== lastName) {
            lastNameIdx = this._names.indexOf(mapping.name);
            lastName = mapping.name;
          }
          nameIdx = lastNameIdx;
          pos = writeVLQ(buffer, pos, nameIdx - previousName);
          previousName = nameIdx;
        }
      }
    }

    return result + decodeBytes(buffer, pos);
  };

SourceMapGenerator.prototype._serializeColumnarMappings =
  function SourceMapGenerator_serializeColumnarMappings(mappings) {
    var len = mappings._length;
    if (len === 0) {
      return '';
    }
    if (!mappings._sorted) {
      mappings._sortColumnar();
    } else {
      mappings._syncChunkLen();
    }

    var chunks = mappings._chunks;
    var numChunks = chunks.length;

    var previousGeneratedColumn = 0;
    var previousGeneratedLine = 1;
    var previousOriginalColumn = 0;
    var previousOriginalLine = 0;
    var previousName = 0;
    var previousSource = 0;
    var lineHasSegment = false;
    var result = '';
    var buffer = SHARED_BUFFER;
    var pos = 0;
    var delta;

    for (var c = 0; c < numChunks; c++) {
      var chunk = chunks[c];
      var cLen = chunk.len;
      var genLines = chunk.genLines;
      var genCols = chunk.genCols;
      var origLines = chunk.origLines;
      var origCols = chunk.origCols;
      var sourceIndices = chunk.sourceIndices;
      var nameIndices = chunk.nameIndices;

      for (var i = 0; i < cLen; i++) {
        if (BUFFER_SIZE - pos < BUFFER_RESERVE) {
          result += decodeBytes(buffer, pos);
          pos = 0;
        }

        var genLine = genLines[i];
        var genCol = genCols[i];
        var sourceIdx = sourceIndices[i];

        if (genLine !== previousGeneratedLine) {
          previousGeneratedColumn = 0;
          var lineDelta = genLine - previousGeneratedLine;
          if (lineDelta <= 64) {
            for (var k = 0; k < lineDelta; k++) {
              buffer[pos++] = 59; // ';'
            }
          } else {
            if (pos > 0) {
              result += decodeBytes(buffer, pos);
              pos = 0;
            }
            result += ';'.repeat(lineDelta);
          }
          previousGeneratedLine = genLine;
          lineHasSegment = true;
        } else if (!lineHasSegment) {
          lineHasSegment = true;
        } else {
          if (genCol === previousGeneratedColumn) {
            var prevS, prevOL, prevOC, prevN;
            if (i > 0) {
              prevS = sourceIndices[i - 1];
              prevOL = origLines[i - 1];
              prevOC = origCols[i - 1];
              prevN = nameIndices[i - 1];
            } else {
              var prevChunk = chunks[c - 1];
              var prevIdx = prevChunk.len - 1;
              prevS = prevChunk.sourceIndices[prevIdx];
              prevOL = prevChunk.origLines[prevIdx];
              prevOC = prevChunk.origCols[prevIdx];
              prevN = prevChunk.nameIndices[prevIdx];
            }
            if (
              sourceIdx === prevS &&
              origLines[i] === prevOL &&
              origCols[i] === prevOC &&
              nameIndices[i] === prevN
            ) {
              continue;
            }
          }
          buffer[pos++] = 44; // ','
        }

        delta = genCol - previousGeneratedColumn;
        previousGeneratedColumn = genCol;
        if (delta >= -15 && delta <= 15) {
          buffer[pos++] = SINGLE_VLQ[delta + 15];
        } else {
          pos = writeVLQ(buffer, pos, delta);
        }

        if (sourceIdx >= 0) {
          delta = sourceIdx - previousSource;
          previousSource = sourceIdx;
          if (delta >= -15 && delta <= 15) {
            buffer[pos++] = SINGLE_VLQ[delta + 15];
          } else {
            pos = writeVLQ(buffer, pos, delta);
          }

          var origLine0 = origLines[i];
          delta = origLine0 - previousOriginalLine;
          previousOriginalLine = origLine0;
          if (delta >= -15 && delta <= 15) {
            buffer[pos++] = SINGLE_VLQ[delta + 15];
          } else {
            pos = writeVLQ(buffer, pos, delta);
          }

          var origCol = origCols[i];
          delta = origCol - previousOriginalColumn;
          previousOriginalColumn = origCol;
          if (delta >= -15 && delta <= 15) {
            buffer[pos++] = SINGLE_VLQ[delta + 15];
          } else {
            pos = writeVLQ(buffer, pos, delta);
          }

          var nameIdx = nameIndices[i];
          if (nameIdx >= 0) {
            delta = nameIdx - previousName;
            previousName = nameIdx;
            if (delta >= -15 && delta <= 15) {
              buffer[pos++] = SINGLE_VLQ[delta + 15];
            } else {
              pos = writeVLQ(buffer, pos, delta);
            }
          }
        }
      }
    }

    return result === ''
      ? decodeBytes(buffer, pos)
      : result + decodeBytes(buffer, pos);
  };

SourceMapGenerator.prototype._generateSourcesContent =
  function SourceMapGenerator_generateSourcesContent(aSources, aSourceRoot) {
    return aSources.map(function (source) {
      if (!this._sourcesContents) {
        return null;
      }
      var exact = this._fromSourceMapContents;
      if (exact) {
        var exactKey = util.toSetString(source);
        if (has.call(exact, exactKey)) {
          return exact[exactKey];
        }
      }
      if (aSourceRoot != null) {
        source = util.relative(aSourceRoot, source);
      }
      var key = util.toSetString(source);
      return has.call(this._sourcesContents, key)
        ? this._sourcesContents[key]
        : null;
    }, this);
  };

/**
 * The indices of the ignored sources in aSources, the generator's `sources`,
 * for the `ignoreList` field.
 */
SourceMapGenerator.prototype._generateIgnoreList =
  function SourceMapGenerator_generateIgnoreList(aSources) {
    var ignoreList = [];
    if (!this._ignoredSources) {
      return ignoreList;
    }
    for (var i = 0; i < aSources.length; i++) {
      if (util.toSetString(aSources[i]) in this._ignoredSources) {
        ignoreList.push(i);
      }
    }
    return ignoreList;
  };

/**
 * Externalize the source map.
 */
SourceMapGenerator.prototype.toJSON = function SourceMapGenerator_toJSON() {
  var map = {
    version: this._version,
    sources: this._sources.toArray(),
    names: this._names.toArray(),
    mappings: this._serializeMappings(),
  };
  if (this._file != null) {
    map.file = this._file;
  }
  if (this._sourceRoot != null) {
    map.sourceRoot = this._sourceRoot;
  }
  if (this._sourcesContents) {
    map.sourcesContent = this._generateSourcesContent(
      map.sources,
      map.sourceRoot
    );
  }
  if (this._ignoredSources) {
    var ignoreList = this._generateIgnoreList(map.sources);
    if (ignoreList.length > 0) {
      map.ignoreList = ignoreList;
    }
  }

  return map;
};

/**
 * Render the source map being generated to a string.
 */
SourceMapGenerator.prototype.toString = function SourceMapGenerator_toString() {
  if (
    this.toJSON !== SourceMapGenerator.prototype.toJSON ||
    this._serializeMappings !==
      SourceMapGenerator.prototype._serializeMappings ||
    this._sources.toArray !== ArraySet.prototype.toArray ||
    this._names.toArray !== ArraySet.prototype.toArray ||
    this._version !== 3 ||
    (this._file != null && typeof this._file !== 'string') ||
    (this._sourceRoot != null && typeof this._sourceRoot !== 'string')
  ) {
    return JSON.stringify(this.toJSON());
  }

  var sources = this._sources._array;
  var names = this._names._array;
  var mappings = this._serializeMappings();

  var out =
    '{"version":3,"sources":' +
    JSON.stringify(sources) +
    ',"names":' +
    JSON.stringify(names) +
    ',"mappings":"' +
    mappings +
    '"';
  if (this._file != null) {
    out += ',"file":' + JSON.stringify(this._file);
  }
  if (this._sourceRoot != null) {
    out += ',"sourceRoot":' + JSON.stringify(this._sourceRoot);
  }
  if (this._sourcesContents) {
    out +=
      ',"sourcesContent":' +
      JSON.stringify(
        this._generateSourcesContent(
          sources,
          this._sourceRoot != null ? this._sourceRoot : undefined
        )
      );
  }
  if (this._ignoredSources) {
    var ignoreList = this._generateIgnoreList(sources);
    if (ignoreList.length > 0) {
      out += ',"ignoreList":' + JSON.stringify(ignoreList);
    }
  }
  return out + '}';
};

exports.SourceMapGenerator = SourceMapGenerator;
