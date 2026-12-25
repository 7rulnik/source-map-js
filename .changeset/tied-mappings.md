---
'source-map-js': patch
---

Fix `originalPositionFor()` for source maps with several mappings at the same generated position: return the last one that has an original position, not the first

Generators map the end of one piece of code and the start of the next at the same position. In minified CSS, a lookup of a rule that follows one added by a PostCSS plugin returned `<no source>`. `eachMapping()` and `SourceMapGenerator` now also always keep such mappings in the order of the source map or of the `addMapping()` calls, as ECMA-426 requires. Before, `eachMapping()` returned them sorted by original position, and so did the generator when the mappings weren't added in generated order.

`originalPositionFor()` also no longer throws for a name index outside `names`: `name` is null.
