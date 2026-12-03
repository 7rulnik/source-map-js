---
'source-map-js': patch
---

Store `SourceMapGenerator` mappings in chunked arrays and inline single-byte VLQ encoding, making `toString()` 1.4–2.1× faster, `addMapping()` up to 1.3× faster and `applySourceMap()` up to 1.4× faster
