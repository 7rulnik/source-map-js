---
'source-map-js': patch
---

Read a source map's `file` as `null` when it isn't a string, as ECMA-426 asks, instead of keeping the value

`SourceMapGenerator.fromSourceMap()` copied such a value into its output.
