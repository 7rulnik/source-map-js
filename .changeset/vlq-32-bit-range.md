---
'source-map-js': patch
---

Fix decoding of positive and negative mapping deltas with magnitudes from 2^30 through 2^31 - 1

`mappings` stores each line, column and index as a delta from the previous one. ECMA-426 allows deltas up to 2^31 - 1 either way. The generator already encoded them correctly, but the consumer read those from 2^30 (1,073,741,824) on with the wrong sign: 2^30 as -2^30, and 2^31 - 1 as -1.
