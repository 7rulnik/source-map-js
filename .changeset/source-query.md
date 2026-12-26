---
'source-map-js': patch
---

Keep the query of a source as it is: `client?http://localhost:8080`, which webpack-dev-server 3 writes, no longer loses a slash, and `a.js?x/../b` no longer becomes `b`. The query of the source map's URL no longer gets into the URLs of the sources
