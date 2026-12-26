---
'source-map-js': patch
---

Fix `originalPositionFor()` for source maps with several `sections` on one line: it now also looks in the next section (#182) and in the previous one

Thanks to [@TanishqPratapSingh01](https://github.com/TanishqPratapSingh01), who proposed a fix with tests in #166.
