---
'source-map-js': patch
---

Fix `SourceMapGenerator.fromSourceMap()` giving a source the wrong content, or none, when the map has a `sourceRoot` that its sources start with

With `sourceRoot: 'src'`, a source `src/a.js` lost its content, and with sources `src/vendor.js` and `vendor.js`, both got the content of `vendor.js`, even when `src/vendor.js` had none.
