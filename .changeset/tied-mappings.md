---
'source-map-js': patch
---

Fix `<no source>` for minified CSS. When several mappings share a position, `eachMapping()` and generated maps now keep their order, and the last one with a source is used in `SourceNode` (#179), `computeColumnSpans()` (#184) and `originalPositionFor()`
