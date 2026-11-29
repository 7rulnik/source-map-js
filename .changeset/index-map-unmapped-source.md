---
'source-map-js': patch
---

Fix `eachMapping()` on index source maps giving a mapping without an original position the source `"."` instead of `null`

`SourceMapGenerator.fromSourceMap()` threw `original.line and original.column are not numbers` on those mappings.
