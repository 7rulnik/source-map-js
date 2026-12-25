---
'source-map-js': patch
---

`SourceNode.fromStringWithSourceMap()` no longer adds the text `undefined` to the code when the source map has mappings on more lines than the code has
