'use strict';

// Before/after cases for small maps, run with `pnpm bench --small`. Build
// tools make a map or a few per file, so what they feel is how fast the
// library starts and how it does on a few hundred small maps.
//
// Each case runs on one or more sets of real maps (small-maps/) and is one
// job a tool does per map. inputs(set) prepares the job's inputs, without the
// library and without timing it, as JSON-safe values sorted by size. The job
// itself is the function of the same name in small-jobs.js.
//
// `entry` is the file of the library the tool loads. Cases without inputs time
// only that.

const path = require('path');
const { decode } = require('./codec');
const { random, pickSegments } = require('./helpers');

const FIXTURES = ['postcss', 'css-tree', 'vue', 'load'];
const LOOKUPS = 20;

const loadMaps = (set) =>
  require(path.join(__dirname, 'small-maps', `${set}.json`));
// The finished maps of a set, as the tool returns them.
const finishedMaps = (set) =>
  set === 'vue' ? loadMaps(set).map((m) => m.merged) : loadMaps(set);

// [generatedLine, generatedColumn, originalLine, originalColumn, name]
function flatMappings(map) {
  return decode(map.mappings).flatMap((segments, line) =>
    segments.map((s) =>
      s.length === 1
        ? [line + 1, s[0], null, null, null]
        : [
            line + 1,
            s[0],
            s[2] + 1,
            s[3],
            s.length === 5 ? map.names[s[4]] : null,
          ]
    )
  );
}

const withContent = (map) => ({
  ...map,
  sourcesContent: map.sources.map(() => '/* content */'),
});

const CASES = [
  {
    name: 'build',
    description: 'addMapping() for every mapping + toString(), as PostCSS does',
    fixtures: ['postcss'],
    inputs: (set) =>
      finishedMaps(set).map((map) => ({
        file: map.file,
        source: map.sources[0],
        mappings: flatMappings(map),
      })),
  },
  {
    name: 'build-css-tree',
    description:
      'the same as css-tree does it, with a generated-only mapping after most others',
    fixtures: ['css-tree'],
    entry: 'lib/source-map-generator.js',
    inputs: (set) =>
      finishedMaps(set).map((map) => ({
        source: map.sources[0],
        mappings: flatMappings(map),
      })),
  },
  {
    name: 'build-direct',
    description:
      "_mappings.add() for every mapping + toJSON(), as Vue's compiler does for blocks and templates",
    fixtures: ['vue'],
    inputs: (set) =>
      loadMaps(set)
        .flatMap(({ block, template }) => [
          { map: block, options: { file: block.file, sourceRoot: '' } },
          { map: template },
        ])
        .map(({ map, options }) => ({
          options,
          source: map.sources[0],
          mappings: flatMappings(map),
        }))
        .sort((a, b) => a.mappings.length - b.mappings.length),
  },
  {
    name: 'merge',
    description:
      "map a template's map through its block's map + toJSON(), as Vue's compiler does",
    fixtures: ['vue'],
    inputs: (set) =>
      loadMaps(set).map(({ block, template }) => ({
        oldMap: withContent(block),
        newMap: withContent(template),
      })),
  },
  {
    name: 'read',
    description: `new SourceMapConsumer(string) + ${LOOKUPS} originalPositionFor()`,
    fixtures: ['postcss', 'vue'],
    inputs: (set) =>
      finishedMaps(set).map((map) => ({
        text: JSON.stringify(withContent(map)),
        queries: pickSegments(decode(map.mappings), LOOKUPS, random(1)).map(
          ([line, s]) => ({ line: line + 1, column: s[0] })
        ),
      })),
  },
  {
    name: 'from-source-map',
    description:
      'new SourceMapConsumer(string) + fromSourceMap() + toString(), as PostCSS does without plugins',
    fixtures: ['postcss', 'vue'],
    inputs: (set) =>
      finishedMaps(set).map((map) => ({
        file: map.file,
        text: JSON.stringify(withContent(map)),
      })),
  },
  {
    name: 'apply-source-map',
    description:
      'build + applySourceMap() of an earlier map read from a string, as PostCSS does after Sass',
    fixtures: ['postcss', 'vue'],
    // The new map points every mapping of the earlier map at itself.
    inputs: (set) =>
      finishedMaps(set).map((map) => ({
        file: map.file,
        source: map.file,
        text: JSON.stringify(withContent(map)),
        mappings: flatMappings(map).map(([line, column]) => [
          line,
          column,
          line,
          column,
          null,
        ]),
      })),
  },
  {
    name: 'main-entry',
    description: "require('source-map-js')",
    fixtures: ['load'],
  },
  {
    name: 'generator-file',
    description:
      "require('source-map-js/lib/source-map-generator.js'), as css-tree does",
    fixtures: ['load'],
    entry: 'lib/source-map-generator.js',
  },
];

exports.CASES = CASES;
exports.FIXTURES = FIXTURES;
// A result as a number, for the timed loops: cheap, and different when the
// result is.
exports.resultSize = (result) =>
  typeof result === 'number'
    ? result
    : typeof result === 'string'
      ? result.length
      : result.mappings.length;
// The file `case` loads, for the copy of the library at `lib`, a path to its
// source-map.js.
exports.entryPath = (lib, { entry = 'source-map.js' }) =>
  path.join(path.dirname(lib), entry);
