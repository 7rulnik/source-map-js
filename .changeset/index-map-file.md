---
'source-map-js': patch
---

Fix `SourceMapConsumer#file` on index source maps: it was always `undefined`, and is now the map's `file`, or `null` when there's none

`SourceMapGenerator#applySourceMap()` can now take the source file from an index map's `file`, as it does from a regular source map's. As ECMA-426 asks, a `file` that isn't a string is read as `null`.
