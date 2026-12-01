---
'source-map-js': patch
---

Parse mappings 3–7× faster, so the first lookup on a new `SourceMapConsumer` returns sooner

The index that `generatedPositionFor()`, `allGeneratedPositionsFor()` and `eachMapping()` in original order need is now built on the first of those calls instead of during parsing. Parsing plus that first reverse lookup is 1.6–2.8× faster.
