---
'source-map-js': patch
---

Fix `eachMapping()` on index source maps giving a mapping without an original position the source `"."` instead of `null`

Also fix `SourceNode.fromStringWithSourceMap()` throwing `Cannot read properties of null (reading 'match')` when it's given a relative path and the source map has code without an original position.
