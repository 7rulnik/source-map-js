# Change Log

## 1.3.0

### Minor Changes

- Add `SourceMapConsumer#ignoreList`, the indices of the sources that are third-party code, and keep it in `SourceMapGenerator.fromSourceMap()` ([#125](https://github.com/7rulnik/source-map-js/pull/125))

  The consumer reads the map's `ignoreList`, or the deprecated `x_google_ignoreList` when there's no `ignoreList`. For an indexed map, it covers the sources of every section. A generator created with `SourceMapGenerator.fromSourceMap()` writes the consumer's ignored sources to `ignoreList`.

### Patch Changes

- Fix `SourceMapGenerator.fromSourceMap()` throwing on the consumer of an index source map ([#132](https://github.com/7rulnik/source-map-js/pull/132))

  It threw `Cannot read properties of undefined (reading 'replace')` for an index map with sources, and `"<source>" is not in the SourceMap.` for one with a source without content.

- Fix `SourceMapConsumer#file` on index source maps: it was always `undefined`, even when the map has a `file` ([#130](https://github.com/7rulnik/source-map-js/pull/130))

  `SourceMapGenerator#applySourceMap()` can now take the source file from an index map's `file`, as it does from a regular source map's. As ECMA-426 asks, a `file` that isn't a string is read as `null`. An index map without `file` still gives `undefined`.

- Fix `eachMapping()` on index source maps dropping the name of every mapping that uses the first entry of a section's `names` ([#128](https://github.com/7rulnik/source-map-js/pull/128))

  `SourceNode.fromStringWithSourceMap()` lost those names too, since it reads the mappings with `eachMapping()`. `originalPositionFor()` wasn't affected. A name index outside a section's `names` now gives no name instead of throwing, as ECMA-426 allows.

- Fix `SourceMapGenerator#applySourceMap()` and `SourceNode.fromStringWithSourceMap()` throwing `"<source>" is not in the SourceMap.` for an index source map with a source that has no content ([#131](https://github.com/7rulnik/source-map-js/pull/131))

- Fix index source maps throwing `Support for url field in sections not implemented` on a section that has both `map` and `url` ([#123](https://github.com/7rulnik/source-map-js/pull/123))

  The section's `map` is now used and `url` is ignored, as ECMA-426 asks for properties it doesn't define. A section with a `url` and no `map` still throws.

- Fix `sourceContentFor()` on index source maps throwing for a source that's in the map but has no content; it now returns `null`, as on regular source maps ([#142](https://github.com/7rulnik/source-map-js/pull/142))

  A source that isn't in the map still throws `"<source>" is not in the SourceMap.`

- Fix `eachMapping()` on index source maps giving a mapping without an original position the source `"."` instead of `null` ([#129](https://github.com/7rulnik/source-map-js/pull/129))

  Also fix `SourceNode.fromStringWithSourceMap()` throwing `Cannot read properties of null (reading 'match')` when it's given a relative path and the source map has code without an original position.

- Drop mappings with a negative generated column, as ECMA-426 asks, instead of keeping them at that column ([#135](https://github.com/7rulnik/source-map-js/pull/135))

  Only invalid source maps have them. `SourceMapGenerator.fromSourceMap()` threw `Invalid mapping` on such a mapping. The other fields of a dropped segment still count for the next segment, as before, so the next segments decode as they did.

- Keep a mapping with a negative original line or column without its original position, as ECMA-426 asks, instead of returning line 0 or a negative column ([#137](https://github.com/7rulnik/source-map-js/pull/137))

  Only invalid source maps have them. `originalPositionFor()` returned `line: 0` or a negative `column` for such a mapping, and `SourceMapGenerator.fromSourceMap()` threw `Invalid mapping` on it. As in the spec, the mapping keeps its name, and its original line and column still count for the next segment.

- Read a `sourcesContent` entry that isn't a string as `null`, as ECMA-426 asks, instead of returning the value from `sourceContentFor()` ([#143](https://github.com/7rulnik/source-map-js/pull/143))

  `hasContentsOfAllSources()` counted such an entry as content, and `SourceMapGenerator.fromSourceMap()` copied it into its output.

- Fix `SourceMapGenerator.fromSourceMap()` giving a source the wrong content, or none, when the map has a `sourceRoot` that its sources start with ([#133](https://github.com/7rulnik/source-map-js/pull/133))

  With `sourceRoot: 'src'`, a source `src/a.js` lost its content, and with sources `src/vendor.js` and `vendor.js`, both got the content of `vendor.js`, even when `src/vendor.js` had none.

- Fix decoding of positive and negative mapping deltas with magnitudes from 2^30 through 2^31 - 1 ([#124](https://github.com/7rulnik/source-map-js/pull/124))

  `mappings` stores each line, column and index as a delta from the previous one. ECMA-426 allows deltas up to 2^31 - 1 either way. The generator already encoded them correctly, but the consumer read those from 2^30 (1,073,741,824) on with the wrong sign: 2^30 as -2^30, and 2^31 - 1 as -1.

## 1.2.4

### Index source maps

- Fix `originalPositionFor` returning nulls at the first column of a section ([#99](https://github.com/7rulnik/source-map-js/pull/99))

  Reported by [@trackoor](https://github.com/trackoor) in [#82](https://github.com/7rulnik/source-map-js/issues/82).

- Fix a section's column offset being applied to its second line instead of its first ([#104](https://github.com/7rulnik/source-map-js/pull/104))

  This affected sections with both a line and a column offset, in `eachMapping`, `generatedPositionFor`, `SourceMapGenerator.fromSourceMap` and `SourceNode.fromStringWithSourceMap`.

- Support `allGeneratedPositionsFor` ([#105](https://github.com/7rulnik/source-map-js/pull/105))

  It threw `TypeError: this._findSourceIndex is not a function`. It now returns the same results as for the equivalent map without sections, with positions from every section that has the source. `generatedPositionFor` on nested index maps threw the same error and works now too.

- Fix `generatedPositionFor` returning made-up positions ([#115](https://github.com/7rulnik/source-map-js/pull/115))

  It only searched the first section that listed the source, and when that section had no match, it returned the section offset added to `null`. It now searches all sections, so `bias` picks the closest mapping across them, and returns nulls when nothing matches.

- Add `computeColumnSpans` ([#116](https://github.com/7rulnik/source-map-js/pull/116))

### Other fixes

- Fix `generatedPositionFor`, `allGeneratedPositionsFor` and `eachMapping` with `ORIGINAL_ORDER` throwing `TypeError` when a source has no mappings ([#100](https://github.com/7rulnik/source-map-js/pull/100))

  Reported by [@trackoor](https://github.com/trackoor) in [#83](https://github.com/7rulnik/source-map-js/issues/83). This is common in bundles, where a source can be listed after its code was tree-shaken away.

- Fix `allGeneratedPositionsFor` returning positions that belong to a different source ([#102](https://github.com/7rulnik/source-map-js/pull/102))

- Fix lookups throwing `RangeError: Maximum call stack size exceeded` on source maps with about 200,000 or more sources ([#113](https://github.com/7rulnik/source-map-js/pull/113))

- Fix `SourceNode#replaceRight` throwing on a node without children ([#114](https://github.com/7rulnik/source-map-js/pull/114))

### TypeScript

- Fix type definitions that didn't match the runtime, without breaking changes ([#117](https://github.com/7rulnik/source-map-js/pull/117))

  - `SourceMapConsumer` accepts `version` as a number, `null` entries in `sourcesContent`, a missing `names`, index maps, JSON strings and the `sourceMapUrl` argument. Reported by [@linsk1998](https://github.com/linsk1998) in [#43](https://github.com/7rulnik/source-map-js/issues/43); a fix for `sourcesContent` was proposed by [@lahmatiy](https://github.com/lahmatiy) in [#75](https://github.com/7rulnik/source-map-js/pull/75).
  - `SourceMapConsumer.fromSourceMap` is declared, and `allGeneratedPositionsFor` takes an optional `column` and returns `lastColumn`.
  - The `skipValidation` and `ignoreInvalidMapping` options of `SourceMapGenerator` are typed.
  - `SourceNode` accepts `null`s and chunk arrays in the constructor, nested arrays in `add` and `prepend`, and a RegExp or a replacer function in `replaceRight`.

  Return types that would need a breaking change, such as the `null`s from `originalPositionFor` ([#30](https://github.com/7rulnik/source-map-js/issues/30)), are documented in comments and left for the next major ([#118](https://github.com/7rulnik/source-map-js/issues/118)).

### Package

- Set `engines.node` to `>=6.0.0` ([#97](https://github.com/7rulnik/source-map-js/pull/97))

  The library already failed to load on older Node versions, so this only adds an install warning there.

## 1.2.3

- Fix CSP violation reported in browsers that don't permit unsafe-eval ([#85](https://github.com/7rulnik/source-map-js/pull/85))

  Reported by [@Viktor-Ivliev](https://github.com/Viktor-Ivliev) in [#81](https://github.com/7rulnik/source-map-js/issues/81). The library no longer uses `new Function` at all. As a side effect, sorting mappings is ~40% faster on Node 22, 24 and 26: consuming source maps is up to 40% faster, and `SourceMapConsumer.fromSourceMap` 20–40% faster.

## 1.2.2

- Fix crash when executing in browser with CSP script-src that don't permit unsafe-eval ([#29](https://github.com/7rulnik/source-map-js/pull/29)) [@xfournet](https://github.com/xfournet)

- Fix denial of service from malicious indexed source maps (CVE-2026-93749) ([#79](https://github.com/7rulnik/source-map-js/pull/79))

  Reported by [@waydeshi](https://github.com/waydeshi) in [#76](https://github.com/7rulnik/source-map-js/issues/76). A fix was also proposed by [@aniebiet](https://github.com/aniebiet) in [#78](https://github.com/7rulnik/source-map-js/pull/78).

## 1.2.1

- Fix TS2306 “not a module” errors in type definitions ([#16](https://github.com/7rulnik/source-map-js/pull/16)) [@andersk](https://github.com/andersk)

- Ensure null source is respected ([#26](https://github.com/7rulnik/source-map-js/pull/26)) [@dragomirtitian](https://github.com/dragomirtitian)

- Improve ts declarations to be null-safe ([#27](https://github.com/7rulnik/source-map-js/pull/27)) [@dragomirtitian](https://github.com/dragomirtitian)

## 1.2.0

Allow to pass options to `SourceMapGenerator` using `SourceMapGenerator.fromSourceMap` as second argument

```js
var generator = sourceMap.SourceMapGenerator.fromSourceMap(
  new SourceMapConsumer(),
  {
    ignoreInvalidMapping: true,
  }
);
```

- Add generator options to fromSourceMap ([#22](https://github.com/7rulnik/source-map-js/pull/22)) [@ai](https://github.com/ai)

## 1.1.0

Add `ignoreInvalidMapping` option to `SourceMapGenerator`. If enabled, source-map-js will not throw an error on the incorrect previous source map. Instead, it will print warnings and ignore broken mappings.

```js
var generator = new sourceMap.SourceMapGenerator({
  file: 'my-generated-javascript-file.js',
  sourceRoot: 'http://example.com/app/js/',
  ignoreInvalidMapping: true,
});
```

- Do not throw an error since broken prev map is popular issue ([#20](https://github.com/7rulnik/source-map-js/pull/20)) [@ai](https://github.com/ai)
- Add ignoreInvalidMapping option ([#21](https://github.com/7rulnik/source-map-js/pull/21)) [@7rulnik](https://github.com/7rulnik)

## 1.0.3

- Use sourceContents when non-null, even if it's an empty string ([#17](https://github.com/7rulnik/source-map-js/pull/17)) [@bshepherdson](https://github.com/bshepherdson)

## 1.0.2

- Add types for path imports ([#13](https://github.com/7rulnik/source-map-js/pull/13)) [@TrySound](https://github.com/TrySound)

## 1.0.1

- Remove cleanComments optimization ([#10](https://github.com/7rulnik/source-map-js/pull/10)) [@ai](https://github.com/ai)

## 1.0.0

- Fix package.json#typings field ([#6](https://github.com/7rulnik/source-map-js/pull/6)) [@chalkygames123](https://github.com/chalkygames123)

- Reduce memory usage of eachMapping w/ loop ([#5](https://github.com/7rulnik/source-map-js/pull/5)) [@noppa](https://github.com/noppa)

- Reduce npm package size ([#7](https://github.com/7rulnik/source-map-js/pull/7)) [@ai](https://github.com/ai)

---

# It doesn't related to this fork:

## 0.5.6

- Fix for regression when people were using numbers as names in source maps. See
  #236.

## 0.5.5

- Fix "regression" of unsupported, implementation behavior that half the world
  happens to have come to depend on. See #235.

- Fix regression involving function hoisting in SpiderMonkey. See #233.

## 0.5.4

- Large performance improvements to source-map serialization. See #228 and #229.

## 0.5.3

- Do not include unnecessary distribution files. See
  commit ef7006f8d1647e0a83fdc60f04f5a7ca54886f86.

## 0.5.2

- Include browser distributions of the library in package.json's `files`. See
  issue #212.

## 0.5.1

- Fix latent bugs in IndexedSourceMapConsumer.prototype._parseMappings. See
  ff05274becc9e6e1295ed60f3ea090d31d843379.

## 0.5.0

- Node 0.8 is no longer supported.

- Use webpack instead of dryice for bundling.

- Big speedups serializing source maps. See pull request #203.

- Fix a bug with `SourceMapConsumer.prototype.sourceContentFor` and sources that
  explicitly start with the source root. See issue #199.

## 0.4.4

- Fix an issue where using a `SourceMapGenerator` after having created a
  `SourceMapConsumer` from it via `SourceMapConsumer.fromSourceMap` failed. See
  issue #191.

- Fix an issue with where `SourceMapGenerator` would mistakenly consider
  different mappings as duplicates of each other and avoid generating them. See
  issue #192.

## 0.4.3

- A very large number of performance improvements, particularly when parsing
  source maps. Collectively about 75% of time shaved off of the source map
  parsing benchmark!

- Fix a bug in `SourceMapConsumer.prototype.allGeneratedPositionsFor` and fuzzy
  searching in the presence of a column option. See issue #177.

- Fix a bug with joining a source and its source root when the source is above
  the root. See issue #182.

- Add the `SourceMapConsumer.prototype.hasContentsOfAllSources` method to
  determine when all sources' contents are inlined into the source map. See
  issue #190.

## 0.4.2

- Add an `.npmignore` file so that the benchmarks aren't pulled down by
  dependent projects. Issue #169.

- Add an optional `column` argument to
  `SourceMapConsumer.prototype.allGeneratedPositionsFor` and better handle lines
  with no mappings. Issues #172 and #173.

## 0.4.1

- Fix accidentally defining a global variable. #170.

## 0.4.0

- The default direction for fuzzy searching was changed back to its original
  direction. See #164.

- There is now a `bias` option you can supply to `SourceMapConsumer` to control
  the fuzzy searching direction. See #167.

- About an 8% speed up in parsing source maps. See #159.

- Added a benchmark for parsing and generating source maps.

## 0.3.0

- Change the default direction that searching for positions fuzzes when there is
  not an exact match. See #154.

- Support for environments using json2.js for JSON serialization. See #156.

## 0.2.0

- Support for consuming "indexed" source maps which do not have any remote
  sections. See pull request #127. This introduces a minor backwards
  incompatibility if you are monkey patching `SourceMapConsumer.prototype`
  methods.

## 0.1.43

- Performance improvements for `SourceMapGenerator` and `SourceNode`. See issue
  #148 for some discussion and issues #150, #151, and #152 for implementations.

## 0.1.42

- Fix an issue where `SourceNode`s from different versions of the source-map
  library couldn't be used in conjunction with each other. See issue #142.

## 0.1.41

- Fix a bug with getting the source content of relative sources with a "./"
  prefix. See issue #145 and [Bug 1090768](bugzil.la/1090768).

- Add the `SourceMapConsumer.prototype.computeColumnSpans` method to compute the
  column span of each mapping.

- Add the `SourceMapConsumer.prototype.allGeneratedPositionsFor` method to find
  all generated positions associated with a given original source and line.

## 0.1.40

- Performance improvements for parsing source maps in SourceMapConsumer.

## 0.1.39

- Fix a bug where setting a source's contents to null before any source content
  had been set before threw a TypeError. See issue #131.

## 0.1.38

- Fix a bug where finding relative paths from an empty path were creating
  absolute paths. See issue #129.

## 0.1.37

- Fix a bug where if the source root was an empty string, relative source paths
  would turn into absolute source paths. Issue #124.

## 0.1.36

- Allow the `names` mapping property to be an empty string. Issue #121.

## 0.1.35

- A third optional parameter was added to `SourceNode.fromStringWithSourceMap`
  to specify a path that relative sources in the second parameter should be
  relative to. Issue #105.

- If no file property is given to a `SourceMapGenerator`, then the resulting
  source map will no longer have a `null` file property. The property will
  simply not exist. Issue #104.

- Fixed a bug where consecutive newlines were ignored in `SourceNode`s.
  Issue #116.

## 0.1.34

- Make `SourceNode` work with windows style ("\r\n") newlines. Issue #103.

- Fix bug involving source contents and the
  `SourceMapGenerator.prototype.applySourceMap`. Issue #100.

## 0.1.33

- Fix some edge cases surrounding path joining and URL resolution.

- Add a third parameter for relative path to
  `SourceMapGenerator.prototype.applySourceMap`.

- Fix issues with mappings and EOLs.

## 0.1.32

- Fixed a bug where SourceMapConsumer couldn't handle negative relative columns
  (issue 92).

- Fixed test runner to actually report number of failed tests as its process
  exit code.

- Fixed a typo when reporting bad mappings (issue 87).

## 0.1.31

- Delay parsing the mappings in SourceMapConsumer until queried for a source
  location.

- Support Sass source maps (which at the time of writing deviate from the spec
  in small ways) in SourceMapConsumer.

## 0.1.30

- Do not join source root with a source, when the source is a data URI.

- Extend the test runner to allow running single specific test files at a time.

- Performance improvements in `SourceNode.prototype.walk` and
  `SourceMapConsumer.prototype.eachMapping`.

- Source map browser builds will now work inside Workers.

- Better error messages when attempting to add an invalid mapping to a
  `SourceMapGenerator`.

## 0.1.29

- Allow duplicate entries in the `names` and `sources` arrays of source maps
  (usually from TypeScript) we are parsing. Fixes github issue 72.

## 0.1.28

- Skip duplicate mappings when creating source maps from SourceNode; github
  issue 75.

## 0.1.27

- Don't throw an error when the `file` property is missing in SourceMapConsumer,
  we don't use it anyway.

## 0.1.26

- Fix SourceNode.fromStringWithSourceMap for empty maps. Fixes github issue 70.

## 0.1.25

- Make compatible with browserify

## 0.1.24

- Fix issue with absolute paths and `file://` URIs. See
  https://bugzilla.mozilla.org/show_bug.cgi?id=885597

## 0.1.23

- Fix issue with absolute paths and sourcesContent, github issue 64.

## 0.1.22

- Ignore duplicate mappings in SourceMapGenerator. Fixes github issue 21.

## 0.1.21

- Fixed handling of sources that start with a slash so that they are relative to
  the source root's host.

## 0.1.20

- Fixed github issue #43: absolute URLs aren't joined with the source root
  anymore.

## 0.1.19

- Using Travis CI to run tests.

## 0.1.18

- Fixed a bug in the handling of sourceRoot.

## 0.1.17

- Added SourceNode.fromStringWithSourceMap.

## 0.1.16

- Added missing documentation.

- Fixed the generating of empty mappings in SourceNode.

## 0.1.15

- Added SourceMapGenerator.applySourceMap.

## 0.1.14

- The sourceRoot is now handled consistently.

## 0.1.13

- Added SourceMapGenerator.fromSourceMap.

## 0.1.12

- SourceNode now generates empty mappings too.

## 0.1.11

- Added name support to SourceNode.

## 0.1.10

- Added sourcesContent support to the customer and generator.
