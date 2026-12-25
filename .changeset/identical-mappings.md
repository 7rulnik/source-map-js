---
'source-map-js': patch
---

Fix `RangeError: Maximum call stack size exceeded` for source maps that repeat the same mapping thousands of times, in `generatedPositionFor()`, `allGeneratedPositionsFor()` and `eachMapping()` in original order
