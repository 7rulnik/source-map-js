---
'source-map-js': patch
---

Code that splices or replaces a consumer's `_generatedMappings` or `_originalMappings` after a lookup, deletes fields from their mapping objects, or empties a generator's `_sources` in place can now get errors or wrong answers, because the faster lookups keep indexes and caches built from them

These are private fields, and changing them this way isn't supported. Freezing or sealing a consumer and running without a global `Map` work as before, and so does writing to a generator's `_sources`, `_names` and `_mappings` the way Vue's compiler does.
