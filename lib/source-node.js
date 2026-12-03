/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var SourceMapGenerator = require('./source-map-generator').SourceMapGenerator;
var SourceMapConsumerModule = require('./source-map-consumer');
var SourceMapConsumer = SourceMapConsumerModule.SourceMapConsumer;
var BasicSourceMapConsumer = SourceMapConsumerModule.BasicSourceMapConsumer;
var util = require('./util');

// Private symbol for identifying `SourceNode`s when multiple versions of
// the source-map library are loaded. This MUST NOT CHANGE across
// versions!
var isSourceNode = '$$$isSourceNode$$$';

/**
 * SourceNodes provide a way to abstract over interpolating/concatenating
 * snippets of generated JavaScript source code while maintaining the line and
 * column information associated with the original source code.
 *
 * @param aLine The original line number.
 * @param aColumn The original column number.
 * @param aSource The original source's filename.
 * @param aChunks Optional. An array of strings which are snippets of
 *        generated JS, or other SourceNodes.
 * @param aName The original identifier.
 */
function SourceNode(aLine, aColumn, aSource, aChunks, aName) {
  var isStrChunk = typeof aChunks === 'string';
  this.children = isStrChunk ? (aChunks ? [aChunks] : []) : [];
  this._sourceContents = null;
  this.line = aLine == null ? null : aLine;
  this.column = aColumn == null ? null : aColumn;
  this.source = aSource == null ? null : aSource;
  this.name = aName == null ? null : aName;
  this[isSourceNode] = true;
  if (aChunks != null && !isStrChunk) {
    this.add(aChunks);
  }
}

Object.defineProperty(SourceNode.prototype, 'sourceContents', {
  configurable: true,
  enumerable: true,
  get: function () {
    if (this._sourceContents === null) {
      this._sourceContents = {};
    }
    return this._sourceContents;
  },
  set: function (value) {
    this._sourceContents = value;
  },
});

/**
 * Creates a SourceNode from generated code and a SourceMapConsumer.
 *
 * @param aGeneratedCode The generated code
 * @param aSourceMapConsumer The SourceMap for the generated code
 * @param aRelativePath Optional. The path that relative sources in the
 *        SourceMapConsumer should be relative to.
 */
SourceNode.fromStringWithSourceMap =
  function SourceNode_fromStringWithSourceMap(
    aGeneratedCode,
    aSourceMapConsumer,
    aRelativePath
  ) {
    // The SourceNode we want to fill with the generated code
    // and the SourceMap
    var node = new SourceNode();

    var codeLength = aGeneratedCode.length;
    var cursor = 0;
    var lineContentEnd = 0;
    var lineFullEnd = 0;
    var hasMoreLines = false;
    var eof = false;

    function loadCurrentLine(start) {
      cursor = start;
      var nlIndex = aGeneratedCode.indexOf('\n', start);
      if (nlIndex === -1) {
        lineContentEnd = codeLength;
        lineFullEnd = codeLength;
        hasMoreLines = false;
      } else {
        lineContentEnd =
          nlIndex > start && aGeneratedCode.charCodeAt(nlIndex - 1) === 13
            ? nlIndex - 1
            : nlIndex;
        lineFullEnd = nlIndex + 1;
        hasMoreLines = true;
      }
    }
    loadCurrentLine(0);

    function shiftNextLine() {
      if (eof) {
        return '';
      }
      var chunk = aGeneratedCode.slice(cursor, lineFullEnd);
      if (hasMoreLines) {
        loadCurrentLine(lineFullEnd);
      } else {
        cursor = codeLength;
        eof = true;
      }
      return chunk;
    }

    function takeFromCurrentLine(count) {
      if (eof || count <= 0 || cursor >= lineContentEnd) {
        return '';
      }
      var end = cursor + count;
      if (end > lineContentEnd) {
        end = lineContentEnd;
      }
      var chunk = aGeneratedCode.slice(cursor, end);
      cursor = end;
      return chunk;
    }

    // Memoize util.join(aRelativePath, source) per source string.
    var joinCache = null;
    var lastRawSource = null;
    var lastJoinedSource = null;
    function joinRelative(source) {
      if (source === lastRawSource && lastJoinedSource !== null) {
        return lastJoinedSource;
      }
      if (joinCache === null) {
        joinCache = new Map();
      } else {
        var hit = joinCache.get(source);
        if (hit !== undefined) {
          lastRawSource = source;
          lastJoinedSource = hit;
          return hit;
        }
      }
      var joined = util.join(aRelativePath, source);
      joinCache.set(source, joined);
      lastRawSource = source;
      lastJoinedSource = joined;
      return joined;
    }

    // We need to remember the position in the generated code.
    var lastGeneratedLine = 1;
    var lastGeneratedColumn = 0;

    // Last mapping state.
    var hasLastMapping = false;
    var lastOriginalLine = null;
    var lastOriginalColumn = null;
    var lastSource = null;
    var lastSourceUndefined = false;
    var lastName = null;

    function addLastMappingWithCode(code) {
      if (lastSourceUndefined) {
        if (code) {
          node.children.push(code);
        }
      } else {
        node.children.push(
          new SourceNode(
            lastOriginalLine,
            lastOriginalColumn,
            lastSource,
            code,
            lastName
          )
        );
      }
    }

    function stepMapping(
      generatedLine,
      generatedColumn,
      originalLine,
      originalColumn,
      source,
      sourceUndefined,
      name
    ) {
      if (hasLastMapping) {
        if (lastGeneratedLine < generatedLine) {
          addLastMappingWithCode(shiftNextLine());
          lastGeneratedLine++;
          lastGeneratedColumn = 0;
        } else {
          var code = takeFromCurrentLine(generatedColumn - lastGeneratedColumn);
          lastGeneratedColumn = generatedColumn;
          addLastMappingWithCode(code);
          lastOriginalLine = originalLine;
          lastOriginalColumn = originalColumn;
          lastSource = source;
          lastSourceUndefined = sourceUndefined;
          lastName = name;
          return;
        }
      }
      while (lastGeneratedLine < generatedLine) {
        if (eof) {
          // The generated code is exhausted. Skip the rest instead of adding
          // empty lines one by one: a mapping may point far past the end of
          // the code (e.g. an indexed map section with a huge offset.line).
          lastGeneratedLine = generatedLine;
          break;
        }
        var skippedLine = shiftNextLine();
        if (skippedLine) {
          node.children.push(skippedLine);
        }
        lastGeneratedLine++;
      }
      if (lastGeneratedColumn < generatedColumn) {
        var prefix = takeFromCurrentLine(generatedColumn);
        if (prefix) {
          node.children.push(prefix);
        }
        lastGeneratedColumn = generatedColumn;
      }
      hasLastMapping = true;
      lastOriginalLine = originalLine;
      lastOriginalColumn = originalColumn;
      lastSource = source;
      lastSourceUndefined = sourceUndefined;
      lastName = name;
    }

    if (
      aSourceMapConsumer instanceof SourceMapConsumer &&
      aSourceMapConsumer.eachMapping === SourceMapConsumer.prototype.eachMapping
    ) {
      var mappings = aSourceMapConsumer._generatedMappings;
      var consumerSources = aSourceMapConsumer._sources;
      var consumerNames = aSourceMapConsumer._names;
      var namesArray = consumerNames._array;
      var namesLen = namesArray.length;
      var sourceRoot = aSourceMapConsumer.sourceRoot;
      var sourceMapURL = aSourceMapConsumer._sourceMapURL;
      var absoluteSources =
        Array.isArray(aSourceMapConsumer._absoluteSources) &&
        sourceRoot === aSourceMapConsumer._absoluteSourcesRoot
          ? aSourceMapConsumer._absoluteSources
          : null;
      var absoluteLen = absoluteSources !== null ? absoluteSources.length : 0;
      var joinedByIndex =
        aRelativePath && absoluteSources !== null
          ? new Array(absoluteLen)
          : null;

      for (var i = 0, mLen = mappings.length; i < mLen; i++) {
        var m = mappings[i];
        var mSourceIdx = m.source;
        var resolvedSource = null;
        if (mSourceIdx !== null) {
          if (
            absoluteSources !== null &&
            mSourceIdx >= 0 &&
            mSourceIdx < absoluteLen
          ) {
            if (joinedByIndex !== null) {
              resolvedSource = joinedByIndex[mSourceIdx];
              if (resolvedSource === undefined) {
                resolvedSource = util.join(
                  aRelativePath,
                  absoluteSources[mSourceIdx]
                );
                joinedByIndex[mSourceIdx] = resolvedSource;
              }
            } else {
              resolvedSource = absoluteSources[mSourceIdx];
            }
          } else {
            resolvedSource = util.computeSourceURL(
              sourceRoot,
              consumerSources.at(mSourceIdx),
              sourceMapURL
            );
            if (aRelativePath) {
              resolvedSource = joinRelative(resolvedSource);
            }
          }
        }

        var mNameIdx = m.name;
        var resolvedName =
          mNameIdx === null
            ? null
            : mNameIdx >= 0 && mNameIdx < namesLen
              ? namesArray[mNameIdx]
              : consumerNames.at(mNameIdx);

        stepMapping(
          m.generatedLine,
          m.generatedColumn,
          m.originalLine,
          m.originalColumn,
          resolvedSource,
          false,
          resolvedName
        );
      }
    } else {
      aSourceMapConsumer.eachMapping(function (mapping) {
        var mSource = mapping.source;
        var srcUndef = mSource === undefined;
        var resolvedSource =
          !srcUndef && aRelativePath && mSource !== null
            ? joinRelative(mSource)
            : mSource;
        stepMapping(
          mapping.generatedLine,
          mapping.generatedColumn,
          mapping.originalLine,
          mapping.originalColumn,
          resolvedSource,
          srcUndef,
          mapping.name
        );
      }, this);
    }

    // We have processed all mappings.
    if (!eof) {
      if (hasLastMapping) {
        // Associate the remaining code in the current line with "lastMapping"
        addLastMappingWithCode(shiftNextLine());
      }
      // and add the remaining lines without any mapping
      if (!eof && cursor < codeLength) {
        node.children.push(aGeneratedCode.slice(cursor));
      }
    }

    // Copy sourcesContent into SourceNode
    if (
      !(aSourceMapConsumer instanceof BasicSourceMapConsumer) ||
      aSourceMapConsumer.sourcesContent != null
    ) {
      var consumerSourcesList = aSourceMapConsumer.sources;
      for (var sIdx = 0; sIdx < consumerSourcesList.length; sIdx++) {
        var sourceFile = consumerSourcesList[sIdx];
        // Every source is in the map, so null only means it has no content.
        // IndexedSourceMapConsumer throws for that unless asked for null.
        var content = aSourceMapConsumer.sourceContentFor(sourceFile, true);
        if (content != null) {
          if (aRelativePath != null) {
            sourceFile = aRelativePath
              ? joinRelative(sourceFile)
              : util.join(aRelativePath, sourceFile);
          }
          node.setSourceContent(sourceFile, content);
        }
      }
    }

    return node;
  };

/**
 * Add a chunk of generated JS to this source node.
 *
 * @param aChunk A string snippet of generated JS code, another instance of
 *        SourceNode, or an array where each member is one of those things.
 */
SourceNode.prototype.add = function SourceNode_add(aChunk) {
  if (Array.isArray(aChunk)) {
    for (var i = 0, len = aChunk.length; i < len; i++) {
      this.add(aChunk[i]);
    }
  } else if (typeof aChunk === 'string' || aChunk[isSourceNode]) {
    if (aChunk) {
      this.children.push(aChunk);
    }
  } else {
    throw new TypeError(
      'Expected a SourceNode, string, or an array of SourceNodes and strings. Got ' +
        aChunk
    );
  }
  return this;
};

/**
 * Add a chunk of generated JS to the beginning of this source node.
 *
 * @param aChunk A string snippet of generated JS code, another instance of
 *        SourceNode, or an array where each member is one of those things.
 */
SourceNode.prototype.prepend = function SourceNode_prepend(aChunk) {
  if (Array.isArray(aChunk)) {
    for (var i = aChunk.length - 1; i >= 0; i--) {
      this.prepend(aChunk[i]);
    }
  } else if (typeof aChunk === 'string' || aChunk[isSourceNode]) {
    this.children.unshift(aChunk);
  } else {
    throw new TypeError(
      'Expected a SourceNode, string, or an array of SourceNodes and strings. Got ' +
        aChunk
    );
  }
  return this;
};

/**
 * Walk over the tree of JS snippets in this node and its children. The
 * walking function is called once for each snippet of JS and is passed that
 * snippet and the its original associated source's line/column location.
 *
 * @param aFn The traversal function.
 */
function SourceNode_walk(aFn) {
  var chunk;
  for (var i = 0, len = this.children.length; i < len; i++) {
    chunk = this.children[i];
    if (typeof chunk === 'string') {
      if (chunk !== '') {
        aFn(chunk, {
          source: this.source,
          line: this.line,
          column: this.column,
          name: this.name,
        });
      }
    } else if (chunk[isSourceNode]) {
      chunk.walk(aFn);
    }
  }
}
SourceNode.prototype.walk = SourceNode_walk;

/**
 * Like `String.prototype.join` except for SourceNodes. Inserts `aStr` between
 * each of `this.children`.
 *
 * @param aSep The separator.
 */
SourceNode.prototype.join = function SourceNode_join(aSep) {
  var newChildren;
  var i;
  var len = this.children.length;
  if (len > 0) {
    newChildren = [];
    for (i = 0; i < len - 1; i++) {
      newChildren.push(this.children[i]);
      newChildren.push(aSep);
    }
    newChildren.push(this.children[i]);
    this.children = newChildren;
  }
  return this;
};

/**
 * Call String.prototype.replace on the very right-most source snippet. Useful
 * for trimming whitespace from the end of a source node, etc.
 *
 * @param aPattern The pattern to replace.
 * @param aReplacement The thing to replace the pattern with.
 */
SourceNode.prototype.replaceRight = function SourceNode_replaceRight(
  aPattern,
  aReplacement
) {
  var lastChild = this.children[this.children.length - 1];
  // Without children, lastChild is undefined and the final branch applies.
  if (lastChild && lastChild[isSourceNode]) {
    lastChild.replaceRight(aPattern, aReplacement);
  } else if (typeof lastChild === 'string') {
    this.children[this.children.length - 1] = lastChild.replace(
      aPattern,
      aReplacement
    );
  } else {
    this.children.push(''.replace(aPattern, aReplacement));
  }
  return this;
};

/**
 * Set the source content for a source file. This will be added to the SourceMapGenerator
 * in the sourcesContent field.
 *
 * @param aSourceFile The filename of the source file
 * @param aSourceContent The content of the source file
 */
SourceNode.prototype.setSourceContent = function SourceNode_setSourceContent(
  aSourceFile,
  aSourceContent
) {
  if (this._sourceContents === null) {
    this._sourceContents = {};
  }
  this._sourceContents[util.toSetString(aSourceFile)] = aSourceContent;
};

/**
 * Walk over the tree of SourceNodes. The walking function is called for each
 * source file content and is passed the filename and source content.
 *
 * @param aFn The traversal function.
 */
SourceNode.prototype.walkSourceContents =
  function SourceNode_walkSourceContents(aFn) {
    for (var i = 0, len = this.children.length; i < len; i++) {
      var child = this.children[i];
      if (typeof child !== 'string' && child[isSourceNode]) {
        child.walkSourceContents(aFn);
      }
    }

    var contents = this._sourceContents;
    if (contents !== null) {
      var sources = Object.keys(contents);
      for (var j = 0, jLen = sources.length; j < jLen; j++) {
        aFn(util.fromSetString(sources[j]), contents[sources[j]]);
      }
    }
  };

function walkToString(node) {
  if (node.walk !== SourceNode_walk) {
    var customStr = '';
    node.walk(function (c) {
      customStr += c;
    });
    return customStr;
  }
  var str = '';
  var children = node.children;
  for (var i = 0, len = children.length; i < len; i++) {
    var chunk = children[i];
    if (typeof chunk === 'string') {
      str += chunk;
    } else if (chunk[isSourceNode]) {
      str += walkToString(chunk);
    }
  }
  return str;
}

/**
 * Return the string representation of this source node. Walks over the tree
 * and concatenates all the various snippets together to one string.
 */
SourceNode.prototype.toString = function SourceNode_toString() {
  return walkToString(this);
};

/**
 * Returns the string representation of this source node along with a source
 * map.
 */
SourceNode.prototype.toStringWithSourceMap =
  function SourceNode_toStringWithSourceMap(aArgs) {
    var generatedCode = '';
    var generatedLine = 1;
    var generatedColumn = 0;
    var map = new SourceMapGenerator(aArgs);
    var sourceMappingActive = false;
    var lastOriginalSource = null;
    var lastOriginalLine = null;
    var lastOriginalColumn = null;
    var lastOriginalName = null;

    var mappedOriginal = { line: 0, column: 0 };
    var mappedGenerated = { line: 0, column: 0 };
    var mappedArg = {
      source: null,
      original: mappedOriginal,
      generated: mappedGenerated,
      name: null,
    };
    var unmappedGenerated = { line: 0, column: 0 };
    var unmappedArg = {
      generated: unmappedGenerated,
    };

    var canDirectPush = this.walk === SourceNode_walk;
    var mapSources = map._sources;
    var mapNames = map._names;
    var mapMappings = map._mappings;
    var mapMappingsArray = mapMappings._array;
    var lastAddedSource = null;
    var lastAddedName = null;

    function emitMapped(
      genLine,
      genCol,
      origSource,
      origLine,
      origColumn,
      origName
    ) {
      if (
        canDirectPush &&
        typeof origSource === 'string' &&
        origSource.length > 0 &&
        typeof origLine === 'number' &&
        origLine > 0 &&
        typeof origColumn === 'number' &&
        origColumn >= 0 &&
        (origName === null || typeof origName === 'string')
      ) {
        if (origSource !== lastAddedSource) {
          if (!mapSources.has(origSource)) {
            mapSources.add(origSource);
          }
          lastAddedSource = origSource;
        }
        if (origName !== null && origName !== lastAddedName) {
          if (!mapNames.has(origName)) {
            mapNames.add(origName);
          }
          lastAddedName = origName;
        }
        var entry = {
          generatedLine: genLine,
          generatedColumn: genCol,
          originalLine: origLine,
          originalColumn: origColumn,
          source: origSource,
          name: origName,
        };
        mapMappingsArray.push(entry);
        mapMappings._last = entry;
      } else {
        if (lastAddedSource !== null) {
          map._lastSource = lastAddedSource;
          map._lastSourceSet = mapSources;
        }
        mappedArg.source = origSource;
        mappedOriginal.line = origLine;
        mappedOriginal.column = origColumn;
        mappedGenerated.line = genLine;
        mappedGenerated.column = genCol;
        mappedArg.name = origName;
        map.addMapping(mappedArg);
        lastAddedSource = map._lastSource;
        lastAddedName = null;
      }
    }

    function emitUnmapped(genLine, genCol) {
      if (canDirectPush) {
        var entry = {
          generatedLine: genLine,
          generatedColumn: genCol,
          originalLine: false,
          originalColumn: false,
          source: null,
          name: null,
        };
        mapMappingsArray.push(entry);
        mapMappings._last = entry;
      } else {
        unmappedGenerated.line = genLine;
        unmappedGenerated.column = genCol;
        map.addMapping(unmappedArg);
      }
    }

    function processChunk(chunk, origSource, origLine, origColumn, origName) {
      generatedCode += chunk;
      if (origSource !== null && origLine !== null && origColumn !== null) {
        if (
          lastOriginalSource !== origSource ||
          lastOriginalLine !== origLine ||
          lastOriginalColumn !== origColumn ||
          lastOriginalName !== origName
        ) {
          emitMapped(
            generatedLine,
            generatedColumn,
            origSource,
            origLine,
            origColumn,
            origName
          );
        }
        lastOriginalSource = origSource;
        lastOriginalLine = origLine;
        lastOriginalColumn = origColumn;
        lastOriginalName = origName;
        sourceMappingActive = true;
      } else if (sourceMappingActive) {
        emitUnmapped(generatedLine, generatedColumn);
        lastOriginalSource = null;
        sourceMappingActive = false;
      }

      var nl = chunk.indexOf('\n');
      if (nl === -1) {
        generatedColumn += chunk.length;
      } else {
        var length = chunk.length;
        while (true) {
          generatedLine++;
          generatedColumn = 0;
          // Mappings end at eol
          if (nl + 1 === length) {
            lastOriginalSource = null;
            sourceMappingActive = false;
            break;
          }
          if (sourceMappingActive) {
            emitMapped(
              generatedLine,
              0,
              origSource,
              origLine,
              origColumn,
              origName
            );
          }
          var nextNl = chunk.indexOf('\n', nl + 1);
          if (nextNl === -1) {
            generatedColumn = length - nl - 1;
            break;
          }
          nl = nextNl;
        }
      }
    }

    function walkNode(node) {
      if (node.walk !== SourceNode_walk) {
        canDirectPush = false;
        node.walk(function (c, orig) {
          processChunk(c, orig.source, orig.line, orig.column, orig.name);
        });
        return;
      }
      var children = node.children;
      var origSource = node.source;
      var origLine = node.line;
      var origColumn = node.column;
      var origName = node.name;
      for (var i = 0, len = children.length; i < len; i++) {
        var chunk = children[i];
        if (typeof chunk === 'string') {
          if (chunk !== '') {
            processChunk(chunk, origSource, origLine, origColumn, origName);
          }
        } else if (chunk[isSourceNode]) {
          walkNode(chunk);
        }
      }
    }

    walkNode(this);

    if (lastAddedSource !== null) {
      map._lastSource = lastAddedSource;
      map._lastSourceSet = mapSources;
    }

    this.walkSourceContents(function (sourceFile, sourceContent) {
      map.setSourceContent(sourceFile, sourceContent);
    });

    return { code: generatedCode, map: map };
  };

exports.SourceNode = SourceNode;
