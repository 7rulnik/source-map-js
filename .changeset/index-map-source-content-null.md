---
'source-map-js': patch
---

Fix `sourceContentFor()` on index source maps throwing for a source that's in the map but has no content; it now returns `null`, as on regular source maps

A source that isn't in the map still throws `"<source>" is not in the SourceMap.`
