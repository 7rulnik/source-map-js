---
'source-map-js': patch
---

Fix `lastColumn` after `computeColumnSpans()` for source maps with several mappings at the same generated position: the mapping that `originalPositionFor()` returns there now spans the code up to the next position. Before, it could end before it started
