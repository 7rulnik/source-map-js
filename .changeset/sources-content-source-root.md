---
'source-map-js': patch
---

Fix `SourceMapGenerator.fromSourceMap()` giving a source another source's content when the map has a relative `sourceRoot`

With `sourceRoot: 'src'` and sources `src/vendor.js` and `vendor.js`, both got the content of `vendor.js`: the generator applied the `sourceRoot` to its sources a second time when it wrote `sourcesContent`.
