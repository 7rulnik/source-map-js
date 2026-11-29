---
'source-map-js': patch
---

Drop mappings with a negative generated column, as ECMA-426 asks, instead of keeping them at that column

Only invalid source maps have them. `SourceMapGenerator.fromSourceMap()` threw `Invalid mapping` on such a mapping. The other fields of a dropped segment still count for the next segment, as before, so the other mappings of such a map don't change.
