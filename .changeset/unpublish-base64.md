---
'source-map-js': patch
---

Remove `lib/base64-vlq.js` and `lib/base64.js` from the package: the library no longer uses them. Minified bundles get 0.9 KB smaller, and `lib/source-map-generator.js` loads faster
