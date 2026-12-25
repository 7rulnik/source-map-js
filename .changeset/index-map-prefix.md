---
'source-map-js': patch
---

Fix `originalPositionFor()` for index maps (with `sections`) that have several sections on one line: before the first mapping of a section, it returns the last mapping of the sections before it, as ECMA-426 requires. Before, it returned `null`s
