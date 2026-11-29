---
'source-map-js': patch
---

Fix index source maps throwing `Support for url field in sections not implemented` on a section that has both `map` and `url`

The section's `map` is now used and `url` is ignored, as ECMA-426 asks for properties it doesn't define. A section with a `url` and no `map` still throws.
