---
'source-map-js': patch
---

Keep a mapping with a negative original line or column without its original position, as ECMA-426 asks, instead of returning line 0 or a negative column

Only invalid source maps have them. `originalPositionFor()` returned `line: 0` or a negative `column` for such a mapping, and `SourceMapGenerator.fromSourceMap()` threw `Invalid mapping` on it. As in the spec, the mapping keeps its name, and its original line and column still count for the next segment.
