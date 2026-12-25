---
'source-map-js': patch
---

Fix `RangeError: Maximum call stack size exceeded` in lookups and `eachMapping()` for source maps that repeat the same mapping thousands of times

The undocumented file `lib/quick-sort.js` is no longer in the package.
