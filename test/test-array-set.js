/* -*- Mode: js; js-indent-level: 2; -*- */
/*
 * Copyright 2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE or:
 * http://opensource.org/licenses/BSD-3-Clause
 */

var test = require('node:test');
var assert = require('node:assert/strict');
var ArraySet = require('../lib/array-set').ArraySet;

function makeTestSet() {
  var set = new ArraySet();
  for (var i = 0; i < 100; i++) {
    set.add(String(i));
  }
  return set;
}

test('.has() membership', () => {
  var set = makeTestSet();
  for (var i = 0; i < 100; i++) {
    assert.ok(set.has(String(i)));
  }
});

test('.indexOf() elements', () => {
  var set = makeTestSet();
  for (var i = 0; i < 100; i++) {
    assert.strictEqual(set.indexOf(String(i)), i);
  }
});

test('.at() indexing', () => {
  var set = makeTestSet();
  for (var i = 0; i < 100; i++) {
    assert.strictEqual(set.at(i), String(i));
  }
});

test('creating from an array', () => {
  var set = ArraySet.fromArray(['foo', 'bar', 'baz', 'quux', 'hasOwnProperty']);

  assert.ok(set.has('foo'));
  assert.ok(set.has('bar'));
  assert.ok(set.has('baz'));
  assert.ok(set.has('quux'));
  assert.ok(set.has('hasOwnProperty'));

  assert.strictEqual(set.indexOf('foo'), 0);
  assert.strictEqual(set.indexOf('bar'), 1);
  assert.strictEqual(set.indexOf('baz'), 2);
  assert.strictEqual(set.indexOf('quux'), 3);

  assert.strictEqual(set.at(0), 'foo');
  assert.strictEqual(set.at(1), 'bar');
  assert.strictEqual(set.at(2), 'baz');
  assert.strictEqual(set.at(3), 'quux');
});

test('that you can add __proto__; see github issue #30', () => {
  var set = new ArraySet();
  set.add('__proto__');
  assert.ok(set.has('__proto__'));
  assert.strictEqual(set.at(0), '__proto__');
  assert.strictEqual(set.indexOf('__proto__'), 0);
});

test('.fromArray() with duplicates', () => {
  var set = ArraySet.fromArray(['foo', 'foo']);
  assert.ok(set.has('foo'));
  assert.strictEqual(set.at(0), 'foo');
  assert.strictEqual(set.indexOf('foo'), 0);
  assert.strictEqual(set.toArray().length, 1);

  set = ArraySet.fromArray(['foo', 'foo'], true);
  assert.ok(set.has('foo'));
  assert.strictEqual(set.at(0), 'foo');
  assert.strictEqual(set.at(1), 'foo');
  assert.strictEqual(set.indexOf('foo'), 0);
  assert.strictEqual(set.toArray().length, 2);
});

test('.add() with duplicates', () => {
  var set = new ArraySet();
  set.add('foo');

  set.add('foo');
  assert.ok(set.has('foo'));
  assert.strictEqual(set.at(0), 'foo');
  assert.strictEqual(set.indexOf('foo'), 0);
  assert.strictEqual(set.toArray().length, 1);

  set.add('foo', true);
  assert.ok(set.has('foo'));
  assert.strictEqual(set.at(0), 'foo');
  assert.strictEqual(set.at(1), 'foo');
  assert.strictEqual(set.indexOf('foo'), 0);
  assert.strictEqual(set.toArray().length, 2);
});

test('.size()', () => {
  var set = new ArraySet();
  set.add('foo');
  set.add('bar');
  set.add('baz');
  assert.strictEqual(set.size(), 3);
});

test('.size() with disallowed duplicates', () => {
  var set = new ArraySet();

  set.add('foo');
  set.add('foo');

  set.add('bar');
  set.add('bar');

  set.add('baz');
  set.add('baz');

  assert.strictEqual(set.size(), 3);
});

test('.size() with allowed duplicates', () => {
  var set = new ArraySet();

  set.add('foo');
  set.add('foo', true);

  set.add('bar');
  set.add('bar', true);

  set.add('baz');
  set.add('baz', true);

  assert.strictEqual(set.size(), 3);
});

test('.at() with out-of-range index throws', () => {
  var set = new ArraySet();
  set.add('foo');
  assert.throws(() => set.at(-1), /No element indexed by -1/);
  assert.throws(() => set.at(1), /No element indexed by 1/);
  assert.throws(() => set.at(100), /No element indexed by 100/);
});

test('.fromArray() with duplicates answers every query like add() would', () => {
  var set = ArraySet.fromArray(['a', 'b', 'a', 'hasOwnProperty'], true);
  assert.strictEqual(set.at(2), 'a');
  assert.deepStrictEqual(set.toArray(), ['a', 'b', 'a', 'hasOwnProperty']);
  assert.strictEqual(set.indexOf('a'), 0);
  assert.strictEqual(set.indexOf('hasOwnProperty'), 3);
  assert.strictEqual(set.has('b'), true);
  assert.strictEqual(set.has('c'), false);
  assert.strictEqual(set.size(), 3);
  assert.throws(() => set.indexOf('c'), { message: '"c" is not in the set.' });
  set.add('c');
  assert.strictEqual(set.indexOf('c'), 4);
  set.add('a', true);
  assert.strictEqual(set.indexOf('a'), 0);
  assert.strictEqual(set.at(5), 'a');
  // The array passed in isn't shared.
  var input = ['x'];
  var copy = ArraySet.fromArray(input, true);
  input.push('y');
  assert.deepStrictEqual(copy.toArray(), ['x']);
  // Each query on a fresh set, before any other.
  assert.strictEqual(ArraySet.fromArray(['a', 'a'], true).size(), 1);
  assert.strictEqual(ArraySet.fromArray(['a', 'b'], true).indexOf('b'), 1);
  assert.strictEqual(ArraySet.fromArray(['a'], true).has('a'), true);
  var added = ArraySet.fromArray(['a'], true);
  added.add('a');
  assert.deepStrictEqual(added.toArray(), ['a']);
  // It's still an ArraySet.
  assert.ok(set instanceof ArraySet);
  assert.strictEqual(set.constructor, ArraySet);
  assert.throws(() => ArraySet.fromArray(null, true), TypeError);
});

test('._intern() and ._getIndex() on ArraySet and LazyArraySet', () => {
  var set = new ArraySet();
  assert.strictEqual(set._getIndex('a'), -1);
  assert.strictEqual(set._intern('a'), 0);
  assert.strictEqual(set._intern('b'), 1);
  assert.strictEqual(set._intern('a'), 0);
  assert.strictEqual(set._getIndex('a'), 0);
  assert.strictEqual(set._getIndex('b'), 1);
  assert.strictEqual(set._getIndex('missing'), -1);

  var lazy1 = ArraySet.fromArray(['x', 'y', 'x'], true);
  assert.strictEqual(lazy1._getIndex('y'), 1);
  assert.strictEqual(lazy1._getIndex('z'), -1);

  var lazy2 = ArraySet.fromArray(['x', 'y', 'x'], true);
  assert.strictEqual(lazy2._intern('x'), 0);
  assert.strictEqual(lazy2._intern('z'), 3);
  assert.deepStrictEqual(lazy2.toArray(), ['x', 'y', 'x', 'z']);
});

test('ArraySet fallback when global Map is unavailable', () => {
  var savedMap = global.Map;
  var resolved = require.resolve('../lib/array-set');
  var savedModule = require.cache[resolved];
  delete require.cache[resolved];
  global.Map = undefined;
  try {
    var FallbackArraySet = require('../lib/array-set').ArraySet;
    var set = new FallbackArraySet();
    assert.strictEqual(set.size(), 0);
    assert.strictEqual(set.has('__proto__'), false);
    assert.strictEqual(set._getIndex('__proto__'), -1);
    set.add('__proto__');
    set.add('__proto__');
    assert.strictEqual(set.has('__proto__'), true);
    assert.strictEqual(set.indexOf('__proto__'), 0);
    assert.strictEqual(set._getIndex('__proto__'), 0);
    set.add('__proto__', true);
    assert.strictEqual(set.size(), 1);
    assert.strictEqual(set.toArray().length, 2);
    assert.strictEqual(set._intern('__proto__'), 0);
    assert.strictEqual(set._intern('other'), 2);
    assert.strictEqual(set.indexOf('other'), 2);
    assert.throws(() => set.indexOf('nope'), /"nope" is not in the set/);

    var fromArr = FallbackArraySet.fromArray(['a', 'b', 'a'], true);
    assert.strictEqual(fromArr.size(), 2);
    assert.deepStrictEqual(fromArr.toArray(), ['a', 'b', 'a']);
  } finally {
    global.Map = savedMap;
    require.cache[resolved] = savedModule;
  }
});
