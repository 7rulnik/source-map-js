---
'source-map-js': patch
---

Fix `SourceMapGenerator.fromSourceMap()` throwing on the consumer of an index source map

It threw `Cannot read properties of undefined (reading 'replace')` for an index map with sources, and `"<source>" is not in the SourceMap.` for one with a source without content.
