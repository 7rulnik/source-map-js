/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var util = require('./util');
var has = Object.prototype.hasOwnProperty;
var hasNativeMap = typeof Map !== 'undefined';

/**
 * A data structure which is a combination of an array and a set. Adding a new
 * member is O(1), testing for membership is O(1), and finding the index of an
 * element is O(1). Removing elements from the set is not supported. Only
 * strings are supported for membership.
 */
function ArraySet() {
  this._array = [];
  this._set = hasNativeMap ? new Map() : Object.create(null);
}

/**
 * Static method for creating ArraySet instances from an existing array.
 */
ArraySet.fromArray = function ArraySet_fromArray(aArray, aAllowDuplicates) {
  if (aAllowDuplicates && hasNativeMap) {
    return new LazyArraySet(aArray);
  }
  var set = new ArraySet();
  for (var i = 0, len = aArray.length; i < len; i++) {
    set.add(aArray[i], aAllowDuplicates);
  }
  return set;
};

// The set fromArray() returns when duplicates are allowed. Every item goes into
// the array, so the map from string to first index can wait until something
// needs it: a consumer builds its names this way and only reads them by index.
// Only these sets check for the missing map; ArraySet's own methods stay as
// they are, so the sets a generator builds with add() don't pay for the check.
function LazyArraySet(aArray) {
  this._array = [];
  for (var i = 0, len = aArray.length; i < len; i++) {
    this._array.push(aArray[i]);
  }
  this._set = null;
}

LazyArraySet.prototype = Object.create(ArraySet.prototype);

// Builds the map of a LazyArraySet: each string maps to its first index, as
// add() would have left it.
function buildMap(aSet) {
  var map = new Map();
  var array = aSet._array;
  for (var i = 0, len = array.length; i < len; i++) {
    if (!map.has(array[i])) {
      map.set(array[i], i);
    }
  }
  aSet._set = map;
}

LazyArraySet.prototype.size = function ArraySet_size() {
  if (this._set === null) buildMap(this);
  return this._set.size;
};

LazyArraySet.prototype.add = function ArraySet_add(aStr, aAllowDuplicates) {
  if (this._set === null) buildMap(this);
  ArraySet.prototype.add.call(this, aStr, aAllowDuplicates);
};

LazyArraySet.prototype.has = function ArraySet_has(aStr) {
  if (this._set === null) buildMap(this);
  return this._set.has(aStr);
};

LazyArraySet.prototype.indexOf = function ArraySet_indexOf(aStr) {
  if (this._set === null) buildMap(this);
  return ArraySet.prototype.indexOf.call(this, aStr);
};

LazyArraySet.prototype._intern = function ArraySet_intern(aStr) {
  if (this._set === null) buildMap(this);
  return ArraySet.prototype._intern.call(this, aStr);
};

LazyArraySet.prototype._getIndex = function ArraySet_getIndex(aStr) {
  if (this._set === null) buildMap(this);
  return ArraySet.prototype._getIndex.call(this, aStr);
};

/**
 * Return how many unique items are in this ArraySet. If duplicates have been
 * added, than those do not count towards the size.
 *
 * @returns Number
 */
ArraySet.prototype.size = function ArraySet_size() {
  return hasNativeMap
    ? this._set.size
    : Object.getOwnPropertyNames(this._set).length;
};

/**
 * Add the given string to this set.
 *
 * @param String aStr
 */
ArraySet.prototype.add = function ArraySet_add(aStr, aAllowDuplicates) {
  if (hasNativeMap) {
    var isDuplicate = this._set.has(aStr);
    var idx = this._array.length;
    if (!isDuplicate || aAllowDuplicates) {
      this._array.push(aStr);
    }
    if (!isDuplicate) {
      this._set.set(aStr, idx);
    }
  } else {
    var sStr = util.toSetString(aStr);
    var isDuplicate = has.call(this._set, sStr);
    var idx = this._array.length;
    if (!isDuplicate || aAllowDuplicates) {
      this._array.push(aStr);
    }
    if (!isDuplicate) {
      this._set[sStr] = idx;
    }
  }
};

/**
 * Add the given string to this set if not already present, and return its
 * index in a single lookup.
 *
 * @param String aStr
 * @returns Number
 */
ArraySet.prototype._intern = function ArraySet_intern(aStr) {
  if (hasNativeMap) {
    var idx = this._set.get(aStr);
    if (idx !== undefined) {
      return idx;
    }
    idx = this._array.length;
    this._array.push(aStr);
    this._set.set(aStr, idx);
    return idx;
  } else {
    var sStr = util.toSetString(aStr);
    if (has.call(this._set, sStr)) {
      return this._set[sStr];
    }
    var idx = this._array.length;
    this._array.push(aStr);
    this._set[sStr] = idx;
    return idx;
  }
};

/**
 * Return the index of the given string in the array, or -1 if it is not in
 * the set.
 *
 * @param String aStr
 * @returns Number
 */
ArraySet.prototype._getIndex = function ArraySet_getIndex(aStr) {
  if (hasNativeMap) {
    var idx = this._set.get(aStr);
    return idx !== undefined ? idx : -1;
  } else {
    var sStr = util.toSetString(aStr);
    return has.call(this._set, sStr) ? this._set[sStr] : -1;
  }
};

/**
 * Is the given string a member of this set?
 *
 * @param String aStr
 */
ArraySet.prototype.has = function ArraySet_has(aStr) {
  if (hasNativeMap) {
    return this._set.has(aStr);
  } else {
    var sStr = util.toSetString(aStr);
    return has.call(this._set, sStr);
  }
};

/**
 * What is the index of the given string in the array?
 *
 * @param String aStr
 */
ArraySet.prototype.indexOf = function ArraySet_indexOf(aStr) {
  if (hasNativeMap) {
    var idx = this._set.get(aStr);
    if (idx >= 0) {
      return idx;
    }
  } else {
    var sStr = util.toSetString(aStr);
    if (has.call(this._set, sStr)) {
      return this._set[sStr];
    }
  }

  throw new Error('"' + aStr + '" is not in the set.');
};

/**
 * What is the element at the given index?
 *
 * @param Number aIdx
 */
ArraySet.prototype.at = function ArraySet_at(aIdx) {
  if (aIdx >= 0 && aIdx < this._array.length) {
    return this._array[aIdx];
  }
  throw new Error('No element indexed by ' + aIdx);
};

/**
 * Returns the array representation of this set (which has the proper indices
 * indicated by indexOf). Note that this is a copy of the internal array used
 * for storing the members so that no one can mess with internal state.
 */
ArraySet.prototype.toArray = function ArraySet_toArray() {
  return this._array.slice();
};

exports.ArraySet = ArraySet;
