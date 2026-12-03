---
'source-map-js': patch
---

Store parsed `SourceMapConsumer` mappings in typed arrays, speeding up parsing up to 2×, lookups up to 2.5× and cutting consumer memory to about a third
