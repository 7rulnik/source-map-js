---
'source-map-js': patch
---

Fix `SourceMapConsumer#file` on index source maps: it was always `undefined`, even when the map has a `file`

`SourceMapGenerator#applySourceMap()` can now take the source file from an index map's `file`, as it does from a regular source map's. As ECMA-426 asks, a `file` that isn't a string is read as `null`. An index map without `file` still gives `undefined`.
