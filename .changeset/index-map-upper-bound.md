---
'source-map-js': patch
---

Fix `originalPositionFor()` with `LEAST_UPPER_BOUND` for index maps (with `sections`) that have several sections on one line: it now finds the next mapping on the line in a later section too. Before, it returned `null`s
