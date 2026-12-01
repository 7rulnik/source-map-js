---
'source-map-js': patch
---

Make `new SourceMapConsumer()` 1.9–5.2× faster before the first lookup, most on maps with many sources or names
