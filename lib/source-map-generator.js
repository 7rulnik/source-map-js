/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var base64VLQ = require('./base64-vlq');
var util = require('./util');
var ArraySet = require('./array-set').ArraySet;
var MappingList = require('./mapping-list').MappingList;

var hasNativeMap = typeof Map !== 'undefined';

// _serializeMappings() writes the mappings as character codes into a buffer
// of this many bytes, and turns it into a string when it is nearly full.
var BUFFER_SIZE = 16384;
// What one mapping can write at most: 64 ';' and five VLQ values of 7 digits
// each, 99 bytes. A typed array silently ignores writes past its end, so a
// smaller reserve would drop output without any error.
var BUFFER_RESERVE = 128;

// Character code of each base 64 digit.
var BASE64_CHAR_CODES = new Uint8Array(64);
(function () {
  var chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (var i = 0; i < chars.length; i++) {
    BASE64_CHAR_CODES[i] = chars.charCodeAt(i);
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
  this._mappings = new MappingList();
  this._sourcesContents = null;
  this._ignoredSources = null;
  // Set by SourceMapGenerator.fromSourceMap().
  this._fromSourceMapContents = null;
  // The source addMapping() last added, and the set it was added to.
  this._lastSource = null;
  this._lastSourceSet = null;
}

SourceMapGenerator.prototype._version = 3;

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

  var state = aSourceMapConsumer._state;
  var usedColumnar = false;
  if (
    state &&
    !Object.prototype.hasOwnProperty.call(aSourceMapConsumer, 'eachMapping') &&
    sourceRoot === aSourceMapConsumer._absoluteSourcesRoot &&
    (aSourceMapConsumer.__generatedMappings === null ||
      aSourceMapConsumer.__generatedMappings === state.generatedMappings)
  ) {
    if (state.parsed === 0) {
      aSourceMapConsumer._parseMappings(
        aSourceMapConsumer._mappings,
        sourceRoot
      );
      if (state.parsed === 0 && aSourceMapConsumer.__generatedMappings) {
        state.parsed = 2;
        state.generatedMappings = aSourceMapConsumer.__generatedMappings;
      }
    }
    if (state.parsed === 1 && state.fastIter) {
      var absoluteSources = aSourceMapConsumer._absoluteSources;
      var maxSource = state.maxSource;
      var resolvedSources = maxSource >= 0 ? new Array(maxSource + 1) : null;
      var allSourcesValid = true;
      for (var s = 0; s <= maxSource; s++) {
        var absSrc = absoluteSources[s];
        var rel = String(
          sourceRoot != null ? util.relative(sourceRoot, absSrc) : absSrc
        );
        if (rel.length === 0 && !generator._skipValidation) {
          allSourcesValid = false;
          break;
        }
        resolvedSources[s] = rel;
      }
      if (allSourcesValid) {
        usedColumnar = true;
        var count = state.count;
        if (count > 0) {
          var data = state.genSlab;
          var end = count * 6;
          var namesArr = aSourceMapConsumer._names._array;
          var maxName = state.maxName;
          var resolvedNames = maxName >= 0 ? new Array(maxName + 1) : null;
          var sourceAdded =
            maxSource >= 0 ? new Uint8Array(maxSource + 1) : null;
          var genMappingsArr = generator._mappings._array;

          for (var b = 0; b < end; b += 6) {
            var src = data[b + 2];
            if (src === -1) {
              genMappingsArr.push({
                generatedLine: data[b],
                generatedColumn: data[b + 1],
                originalLine: false,
                originalColumn: false,
                source: null,
                name: null,
              });
            } else {
              var relSrc = resolvedSources[src];
              if (sourceAdded[src] === 0) {
                sourceAdded[src] = 1;
                if (!generator._sources.has(relSrc)) {
                  generator._sources.add(relSrc);
                }
              }

              var nm = data[b + 5];
              var nameStr = null;
              if (nm !== -1) {
                nameStr = resolvedNames[nm];
                if (nameStr === undefined) {
                  nameStr = String(namesArr[nm]);
                  if (!generator._names.has(nameStr)) {
                    generator._names.add(nameStr);
                  }
                  resolvedNames[nm] = nameStr;
                }
              }

              genMappingsArr.push({
                generatedLine: data[b],
                generatedColumn: data[b + 1],
                originalLine: data[b + 3],
                originalColumn: data[b + 4],
                source: relSrc,
                name: nameStr,
              });
            }
          }
          generator._mappings._last = genMappingsArr[count - 1];
        }
      }
    }
  }

  if (!usedColumnar) {
    // util.relative(sourceRoot, source) of each source seen so far.
    var relativeSources = hasNativeMap ? new Map() : null;
    aSourceMapConsumer.eachMapping(function (mapping) {
      var newMapping = {
        generated: {
          line: mapping.generatedLine,
          column: mapping.generatedColumn,
        },
      };

      if (mapping.source != null) {
        newMapping.source = mapping.source;
        if (sourceRoot != null) {
          var relativeSource =
            relativeSources !== null
              ? relativeSources.get(mapping.source)
              : undefined;
          if (relativeSource === undefined) {
            relativeSource = util.relative(sourceRoot, mapping.source);
            if (relativeSources !== null) {
              relativeSources.set(mapping.source, relativeSource);
            }
          }
          newMapping.source = relativeSource;
        }

        newMapping.original = {
          line: mapping.originalLine,
          column: mapping.originalColumn,
        };

        if (mapping.name != null) {
          newMapping.name = mapping.name;
        }
      }

      generator.addMapping(newMapping);
    });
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

    if (!generator._sources.has(sourceRelative)) {
      generator._sources.add(sourceRelative);
    }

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
      if (
        content != null ||
        !Object.prototype.hasOwnProperty.call(contents, key)
      ) {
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
        if (!this._sources.has(source)) this._sources.add(source);
        this._lastSource = source;
        this._lastSourceSet = this._sources;
      }
    }

    if (name != null) {
      name = String(name);
      if (!this._names.has(name)) {
        this._names.add(name);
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
    var rewrittenSources = hasNativeMap ? new Map() : null;

    // Find mappings for the "sourceFile"
    this._mappings.unsortedForEach(function (mapping) {
      if (mapping.source === sourceFile && mapping.originalLine != null) {
        // Check if it can be mapped by the source map, then update the mapping.
        var original = aSourceMapConsumer.originalPositionFor({
          line: mapping.originalLine,
          column: mapping.originalColumn,
        });
        if (original.source != null) {
          // Copy mapping
          var rewritten =
            rewrittenSources !== null
              ? rewrittenSources.get(original.source)
              : undefined;
          if (rewritten === undefined) {
            rewritten = original.source;
            if (aSourceMapPath != null) {
              rewritten = util.join(aSourceMapPath, rewritten);
            }
            if (sourceRoot != null) {
              rewritten = util.relative(sourceRoot, rewritten);
            }
            if (rewrittenSources !== null) {
              rewrittenSources.set(original.source, rewritten);
            }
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
      if (source != null && !newSources.has(source)) {
        newSources.add(source);
      }

      var name = mapping.name;
      if (name != null && !newNames.has(name)) {
        newNames.add(name);
      }
    }, this);
    this._sources = newSources;
    this._names = newNames;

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

    var mappings = this._mappings.toArray();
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

SourceMapGenerator.prototype._generateSourcesContent =
  function SourceMapGenerator_generateSourcesContent(aSources, aSourceRoot) {
    return aSources.map(function (source) {
      if (!this._sourcesContents) {
        return null;
      }
      var exact = this._fromSourceMapContents;
      if (exact) {
        var exactKey = util.toSetString(source);
        if (Object.prototype.hasOwnProperty.call(exact, exactKey)) {
          return exact[exactKey];
        }
      }
      if (aSourceRoot != null) {
        source = util.relative(aSourceRoot, source);
      }
      var key = util.toSetString(source);
      return Object.prototype.hasOwnProperty.call(this._sourcesContents, key)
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
  return JSON.stringify(this.toJSON());
};

exports.SourceMapGenerator = SourceMapGenerator;
