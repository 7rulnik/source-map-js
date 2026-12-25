---
'source-map-js': patch
---

`SourceNode.fromStringWithSourceMap()` no longer loses the source of a piece of code when the source map also has a mapping without a source at the same position. css-tree writes such source maps. Index maps (with `sections`) aren't changed
