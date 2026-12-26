---
'source-map-js': patch
---

Much faster on real source maps: `originalPositionFor()` 1.6–3× (#146), `generatedPositionFor()` 5–10× (#147), `toString()` 2.5–4.5× (#149), `applySourceMap()` 10× (#150), parsing 4–7×
