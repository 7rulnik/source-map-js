---
'source-map-js': patch
---

Make `originalPositionFor()` about 3× faster on source maps with many lines

On the first lookup the consumer builds an index of where each generated line's mappings start, and then searches only the needle's line. For a map with 32,000 lines that takes about 0.5 ms. Maps that keep most mappings on a few lines, like minified one-line bundles, skip it.
