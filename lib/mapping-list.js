/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2014 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var util = require('./util');

var EMPTY_ARRAY = [];
// Chunk sizes stay small so FixedArrays live in V8 NewSpace and never trigger
// large-object or external-memory OldSpace Mark-Compact GCs. Each chunk is four
// times as long as the one before it (32, 128, 512, 2048, 8192), so a map with a
// few dozen mappings doesn't pay for hundreds of unused rows.
var FIRST_CHUNK_CAPACITY = 32;
var MAX_CHUNK_CAPACITY = 8192;

function MappingChunk(aCapacity) {
  this.genLines = new Array(aCapacity);
  this.genCols = new Array(aCapacity);
  this.origLines = new Array(aCapacity);
  this.origCols = new Array(aCapacity);
  this.sourceIndices = new Array(aCapacity);
  this.nameIndices = new Array(aCapacity);
  this.len = 0;
}

/**
 * Determine whether mappingB is after mappingA with respect to generated
 * position.
 */
function generatedPositionAfter(mappingA, mappingB) {
  // Optimized for most common case
  var lineA = mappingA.generatedLine;
  var lineB = mappingB.generatedLine;
  var columnA = mappingA.generatedColumn;
  var columnB = mappingB.generatedColumn;
  return (
    lineB > lineA ||
    (lineB == lineA && columnB >= columnA) ||
    util.compareByGeneratedPositionsInflated(mappingA, mappingB) <= 0
  );
}

/**
 * Compare two columnar rows `a` and `b` using the exact order of
 * `util.compareByGeneratedPositionsInflated`, breaking exact ties by row index
 * so sorting is strictly ordered and stable.
 */
function compareColumnarRows(
  a,
  b,
  genLines,
  genCols,
  sourceIndices,
  origLines,
  origCols,
  nameIndices,
  sourcesArray,
  namesArray
) {
  var cmp = genLines[a] - genLines[b];
  if (cmp !== 0) {
    return cmp;
  }

  cmp = genCols[a] - genCols[b];
  if (cmp !== 0) {
    return cmp;
  }

  var sA = sourceIndices[a];
  var sB = sourceIndices[b];
  if (sA !== sB) {
    if (sA === -1) {
      return 1;
    }
    if (sB === -1) {
      return -1;
    }
    var srcA = sourcesArray[sA];
    var srcB = sourcesArray[sB];
    if (srcA !== srcB) {
      return srcA > srcB ? 1 : -1;
    }
  }

  cmp = origLines[a] - origLines[b];
  if (cmp !== 0) {
    return cmp;
  }

  cmp = origCols[a] - origCols[b];
  if (cmp !== 0) {
    return cmp;
  }

  var nA = nameIndices[a];
  var nB = nameIndices[b];
  if (nA !== nB) {
    if (nA === -1) {
      return 1;
    }
    if (nB === -1) {
      return -1;
    }
    var nameA = namesArray[nA];
    var nameB = namesArray[nB];
    if (nameA !== nameB) {
      return nameA > nameB ? 1 : -1;
    }
  }

  return a - b;
}

function quickSortOrder(
  order,
  p,
  r,
  genLines,
  genCols,
  sourceIndices,
  origLines,
  origCols,
  nameIndices,
  sourcesArray,
  namesArray
) {
  while (p < r) {
    var mid = (p + r) >>> 1;
    var pivot = order[mid];
    order[mid] = order[r];
    order[r] = pivot;
    var i = p - 1;
    for (var j = p; j < r; j++) {
      if (
        compareColumnarRows(
          order[j],
          pivot,
          genLines,
          genCols,
          sourceIndices,
          origLines,
          origCols,
          nameIndices,
          sourcesArray,
          namesArray
        ) < 0
      ) {
        i++;
        var tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
    }
    var q = i + 1;
    order[r] = order[q];
    order[q] = pivot;
    if (q - p < r - q) {
      quickSortOrder(
        order,
        p,
        q - 1,
        genLines,
        genCols,
        sourceIndices,
        origLines,
        origCols,
        nameIndices,
        sourcesArray,
        namesArray
      );
      p = q + 1;
    } else {
      quickSortOrder(
        order,
        q + 1,
        r,
        genLines,
        genCols,
        sourceIndices,
        origLines,
        origCols,
        nameIndices,
        sourcesArray,
        namesArray
      );
      r = q - 1;
    }
  }
}

/**
 * A data structure to provide a sorted view of accumulated mappings in a
 * performance conscious manner. It trades a negligible overhead in general
 * case for a large speedup in case of mappings being added in order.
 */
function MappingList(aOwner) {
  this._array = [];
  this._sorted = true;
  // Serves as infimum
  this._last = { generatedLine: -1, generatedColumn: 0 };
  this._owner = aOwner || null;
  this._sourcesSet = aOwner ? aOwner._sources : null;
  this._namesSet = aOwner ? aOwner._names : null;
  this._objectMode = !aOwner;
  this._chunks = aOwner ? [] : null;
  this._length = 0;
  this._chunkPos = 0;
  this._chunkCap = 0;
  this._lastGenLine = -1;
  this._lastGenCol = 0;
  this._lastIndex = -1;
  this._curGenLines = EMPTY_ARRAY;
  this._curGenCols = EMPTY_ARRAY;
  // Stored 0-based (originalLine - 1), or -1 when unmapped.
  this._curOrigLines = EMPTY_ARRAY;
  this._curOrigCols = EMPTY_ARRAY;
  this._curSourceIndices = EMPTY_ARRAY;
  this._curNameIndices = EMPTY_ARRAY;
}

MappingList.prototype._allocChunk = function MappingList_allocChunk() {
  var chunks = this._chunks;
  var numChunks = chunks.length;
  if (numChunks > 0) {
    chunks[numChunks - 1].len = this._chunkPos;
  }
  var cap =
    numChunks === 0
      ? FIRST_CHUNK_CAPACITY
      : Math.min(this._chunkCap * 4, MAX_CHUNK_CAPACITY);
  var chunk = new MappingChunk(cap);
  chunks.push(chunk);
  this._curGenLines = chunk.genLines;
  this._curGenCols = chunk.genCols;
  this._curOrigLines = chunk.origLines;
  this._curOrigCols = chunk.origCols;
  this._curSourceIndices = chunk.sourceIndices;
  this._curNameIndices = chunk.nameIndices;
  this._chunkPos = 0;
  this._chunkCap = cap;
  return 0;
};

MappingList.prototype._syncChunkLen = function MappingList_syncChunkLen() {
  var chunks = this._chunks;
  if (chunks !== null && chunks.length > 0) {
    chunks[chunks.length - 1].len = this._chunkPos;
  }
};

MappingList.prototype._addColumnar = function MappingList_addColumnar(
  aGenLine,
  aGenCol,
  aOrigLine0,
  aOrigCol,
  aSourceIdx,
  aNameIdx
) {
  var pos = this._chunkPos;
  if (pos === this._chunkCap) {
    pos = this._allocChunk();
  }
  var flatIdx = this._length;
  if (
    aGenLine > this._lastGenLine ||
    (aGenLine === this._lastGenLine && aGenCol >= this._lastGenCol)
  ) {
    this._lastGenLine = aGenLine;
    this._lastGenCol = aGenCol;
    this._lastIndex = flatIdx;
  } else {
    this._sorted = false;
  }
  this._curGenLines[pos] = aGenLine;
  this._curGenCols[pos] = aGenCol;
  this._curOrigLines[pos] = aOrigLine0;
  this._curOrigCols[pos] = aOrigCol;
  this._curSourceIndices[pos] = aSourceIdx;
  this._curNameIndices[pos] = aNameIdx;
  this._chunkPos = pos + 1;
  this._length = flatIdx + 1;
};

MappingList.prototype._sortColumnar = function MappingList_sortColumnar() {
  this._syncChunkLen();
  var len = this._length;
  var chunks = this._chunks;
  var numChunks = chunks.length;

  var flatGenLines = new Int32Array(len);
  var flatGenCols = new Int32Array(len);
  var flatOrigLines = new Int32Array(len);
  var flatOrigCols = new Int32Array(len);
  var flatSourceIndices = new Int32Array(len);
  var flatNameIndices = new Int32Array(len);

  var offset = 0;
  for (var c = 0; c < numChunks; c++) {
    var chunk = chunks[c];
    var cLen = chunk.len;
    var cGenLines = chunk.genLines;
    var cGenCols = chunk.genCols;
    var cOrigLines = chunk.origLines;
    var cOrigCols = chunk.origCols;
    var cSourceIndices = chunk.sourceIndices;
    var cNameIndices = chunk.nameIndices;
    for (var m = 0; m < cLen; m++, offset++) {
      flatGenLines[offset] = cGenLines[m];
      flatGenCols[offset] = cGenCols[m];
      flatOrigLines[offset] = cOrigLines[m];
      flatOrigCols[offset] = cOrigCols[m];
      flatSourceIndices[offset] = cSourceIndices[m];
      flatNameIndices[offset] = cNameIndices[m];
    }
  }

  var order = new Int32Array(len);
  for (var i = 0; i < len; i++) {
    order[i] = i;
  }

  quickSortOrder(
    order,
    0,
    len - 1,
    flatGenLines,
    flatGenCols,
    flatSourceIndices,
    flatOrigLines,
    flatOrigCols,
    flatNameIndices,
    this._sourcesSet._array,
    this._namesSet._array
  );

  var k = 0;
  for (var ci = 0; ci < numChunks; ci++) {
    var dstChunk = chunks[ci];
    var dstLen = dstChunk.len;
    var dstGenLines = dstChunk.genLines;
    var dstGenCols = dstChunk.genCols;
    var dstOrigLines = dstChunk.origLines;
    var dstOrigCols = dstChunk.origCols;
    var dstSourceIndices = dstChunk.sourceIndices;
    var dstNameIndices = dstChunk.nameIndices;
    for (var j = 0; j < dstLen; j++, k++) {
      var src = order[k];
      dstGenLines[j] = flatGenLines[src];
      dstGenCols[j] = flatGenCols[src];
      dstOrigLines[j] = flatOrigLines[src];
      dstOrigCols[j] = flatOrigCols[src];
      dstSourceIndices[j] = flatSourceIndices[src];
      dstNameIndices[j] = flatNameIndices[src];
    }
  }

  var lastChunk = chunks[numChunks - 1];
  var lastPos = lastChunk.len - 1;
  this._sorted = true;
  this._lastIndex = len - 1;
  this._lastGenLine = lastChunk.genLines[lastPos];
  this._lastGenCol = lastChunk.genCols[lastPos];
};

/**
 * Copy the mappings, in generated order, into rows laid out like a consumer's
 * `genSlab` (see ConsumerState in source-map-consumer.js) and describe them on
 * `aState`. Returns null, leaving `aState` alone, when a row can't hold a value.
 */
MappingList.prototype._toRows = function MappingList_toRows(aState) {
  if (!this._sorted) {
    this._sortColumnar();
  }
  this._syncChunkLen();
  var names = this._namesSet._array;
  var rows = new Int32Array(this._length * 6);
  var maxSource = -1;
  var maxName = -1;
  var hasUnmapped = false;
  var pos = 0;
  for (var c = 0; c < this._chunks.length; c++) {
    var chunk = this._chunks[c];
    for (var i = 0; i < chunk.len; i++, pos += 6) {
      rows[pos] = chunk.genLines[i];
      rows[pos + 1] = chunk.genCols[i];
      var source = chunk.sourceIndices[i];
      if (source === -1) {
        hasUnmapped = true;
        rows[pos + 2] = -1;
        rows[pos + 3] = -1;
        rows[pos + 4] = -1;
        rows[pos + 5] = -1;
        continue;
      }
      // Lines are 0-based here and 1-based in a row, where 2^31 doesn't fit.
      var origLine0 = chunk.origLines[i];
      if (origLine0 === 2147483647) {
        return null;
      }
      var name = chunk.nameIndices[i];
      // A consumer made from a generator has no name for an empty one.
      if (name !== -1 && names[name] === '') {
        name = -1;
      }
      rows[pos + 2] = source;
      rows[pos + 3] = origLine0 + 1;
      rows[pos + 4] = chunk.origCols[i];
      rows[pos + 5] = name;
      if (source > maxSource) maxSource = source;
      if (name > maxName) maxName = name;
    }
  }
  aState.count = this._length;
  aState.maxSource = maxSource;
  aState.maxName = maxName;
  aState.hasUnmapped = hasUnmapped;
  return rows;
};

MappingList.prototype._clearColumnar = function MappingList_clearColumnar() {
  this._chunks = null;
  this._curGenLines = EMPTY_ARRAY;
  this._curGenCols = EMPTY_ARRAY;
  this._curOrigLines = EMPTY_ARRAY;
  this._curOrigCols = EMPTY_ARRAY;
  this._curSourceIndices = EMPTY_ARRAY;
  this._curNameIndices = EMPTY_ARRAY;
  this._length = 0;
  this._chunkPos = 0;
  this._chunkCap = 0;
  this._objectMode = true;
};

MappingList.prototype._materialize = function MappingList_materialize() {
  var len = this._length;
  var arr = new Array(len);
  if (len > 0) {
    this._syncChunkLen();
    var chunks = this._chunks;
    var sourcesArray = this._sourcesSet._array;
    var namesArray = this._namesSet._array;
    var outIdx = 0;
    for (var c = 0; c < chunks.length; c++) {
      var chunk = chunks[c];
      var cLen = chunk.len;
      var genLines = chunk.genLines;
      var genCols = chunk.genCols;
      var origLines = chunk.origLines;
      var origCols = chunk.origCols;
      var sourceIndices = chunk.sourceIndices;
      var nameIndices = chunk.nameIndices;
      for (var i = 0; i < cLen; i++) {
        var sIdx = sourceIndices[i];
        var nIdx = nameIndices[i];
        arr[outIdx++] = {
          generatedLine: genLines[i],
          generatedColumn: genCols[i],
          originalLine: sIdx >= 0 ? origLines[i] + 1 : false,
          originalColumn: sIdx >= 0 ? origCols[i] : false,
          source: sIdx >= 0 ? sourcesArray[sIdx] : null,
          name: nIdx >= 0 ? namesArray[nIdx] : null,
        };
      }
    }
    this._last = arr[this._lastIndex];
  }
  this._array = arr;
  this._clearColumnar();
};

/**
 * Iterate through internal items. This method takes the same arguments that
 * `Array.prototype.forEach` takes.
 *
 * NOTE: The order of the mappings is NOT guaranteed.
 */
MappingList.prototype.unsortedForEach = function MappingList_forEach(
  aCallback,
  aThisArg
) {
  if (!this._objectMode) {
    this._materialize();
  }
  this._array.forEach(aCallback, aThisArg);
};

/**
 * Add the given source mapping.
 *
 * SourceMapGenerator.prototype.addMapping() writes to the chunks itself. This
 * is for mappings that don't fit in them, and for code that calls it directly,
 * such as Vue's compiler. The caller has already built the object, so keeping
 * it is faster than copying its fields into the chunks.
 *
 * @param Object aMapping
 */
MappingList.prototype.add = function MappingList_add(aMapping) {
  if (!this._objectMode) {
    this._materialize();
  }

  if (generatedPositionAfter(this._last, aMapping)) {
    this._last = aMapping;
    this._array.push(aMapping);
  } else {
    this._sorted = false;
    this._array.push(aMapping);
  }
};

/**
 * Returns the flat, sorted array of mappings. The mappings are sorted by
 * generated position.
 *
 * WARNING: This method returns internal data without copying, for
 * performance. The return value must NOT be mutated, and should be treated as
 * an immutable borrow. If you want to take ownership, you must make your own
 * copy.
 */
MappingList.prototype.toArray = function MappingList_toArray() {
  if (!this._objectMode) {
    this._materialize();
  }
  if (!this._sorted) {
    this._array.sort(util.compareByGeneratedPositionsInflated);
    this._sorted = true;
  }
  return this._array;
};

exports.MappingList = MappingList;
