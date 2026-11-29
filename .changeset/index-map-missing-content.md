---
'source-map-js': patch
---

Fix `SourceMapGenerator#applySourceMap()` and `SourceNode.fromStringWithSourceMap()` throwing `"<source>" is not in the SourceMap.` for an index source map with a source that has no content
