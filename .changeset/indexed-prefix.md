---
'source-map-js': patch
---

Fix `originalPositionFor` returning nulls before the first mapping in a section when an earlier section maps the same line.

A greatest-lower-bound lookup can now cross empty sections. An explicitly unmapped segment still stops the search. See #160 (b).
