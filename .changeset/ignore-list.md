---
'source-map-js': minor
---

Add `SourceMapConsumer#ignoreList`, the indices of the sources that are third-party code, and keep it in `SourceMapGenerator.fromSourceMap()`

The consumer reads the map's `ignoreList`, or the deprecated `x_google_ignoreList` when there's no `ignoreList`. For an indexed map, it covers the sources of every section. A generator created with `SourceMapGenerator.fromSourceMap()` writes the consumer's ignored sources to `ignoreList`.
