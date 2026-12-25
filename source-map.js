/*
 * Copyright 2009-2011 Mozilla Foundation and contributors
 * Licensed under the New BSD license. See LICENSE.txt or:
 * http://opensource.org/licenses/BSD-3-Clause
 */
exports.SourceMapGenerator =
  require('./lib/source-map-generator').SourceMapGenerator;
exports.SourceMapConsumer =
  require('./lib/source-map-consumer').SourceMapConsumer;

// SourceNode is loaded on first use, because most programs never need it. The
// first read or write makes it a plain property like the other two.
//
// Node finds the names for `import { SourceNode }` in the text of this file:
// it needs an `exports.SourceNode =`, and before Node 24.14 it drops a name
// that Object.defineProperty() gets as a string literal together with a getter
// like this one. So the name is in a variable.
var lazyName = 'SourceNode';
Object.defineProperty(exports, lazyName, {
  configurable: true,
  enumerable: true,
  get: function () {
    return (exports.SourceNode = require('./lib/source-node').SourceNode);
  },
  set: function (value) {
    Object.defineProperty(exports, lazyName, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: value,
    });
  },
});
