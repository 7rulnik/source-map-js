---
'source-map-js': patch
---

Fix decoding of mapping values from 2^30 up to 2^31 - 1, which came out as wrong numbers, often negative

ECMA-426 allows values up to 2^31 - 1 in `mappings`, and the generator already encoded them correctly, but the consumer read values from 2^30 (1,073,741,824) on as negative 32-bit numbers. This only affects lines or columns that large, or deltas between them that large.
