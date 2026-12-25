---
'source-map-js': patch
---

Read a source map's `file` as `null` when it isn't a string, as ECMA-426 requires. For such a map, `applySourceMap()` now needs its second argument, as for a map without a `file`: before, it ran but mapped nothing
