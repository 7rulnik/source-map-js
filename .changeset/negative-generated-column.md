---
'source-map-js': patch
---

Drop mappings with a negative generated column, as ECMA-426 asks, instead of keeping them at that column

Only invalid source maps have them. `SourceMapGenerator.fromSourceMap()` threw `Invalid mapping` on such a map, and now copies it without the dropped mappings. As in the spec, the other fields of a dropped segment don't change the position that the next segment is relative to.
