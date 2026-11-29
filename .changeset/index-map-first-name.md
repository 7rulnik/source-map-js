---
'source-map-js': patch
---

Fix `eachMapping()` on index source maps dropping the name of every mapping that uses the first entry of a section's `names`

`SourceNode.fromStringWithSourceMap()` lost those names too, since it reads the mappings with `eachMapping()`. `originalPositionFor()` wasn't affected.
