---
'source-map-js': patch
---

Speed up `SourceMapGenerator.fromSourceMap()`, `SourceMapGenerator.prototype.applySourceMap()` and `SourceMapConsumer.fromSourceMap()`: mappings are copied as integers, without an object per mapping
