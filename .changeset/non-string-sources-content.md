---
'source-map-js': patch
---

Read a `sourcesContent` entry that isn't a string as `null`, as ECMA-426 asks, instead of returning the value from `sourceContentFor()`

`hasContentsOfAllSources()` counted such an entry as content, and `SourceMapGenerator.fromSourceMap()` copied it into its output.
