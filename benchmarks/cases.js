'use strict';

// Before/after cases. Each exercises one part of the public API on a fixture:
//
//   setup(lib, fixture) → { run, checksum? }
//
// setup() does everything that shouldn't be timed. run() is one timed unit of
// work; it returns a number derived from the results, so V8 can't skip the
// work. checksum() (run() when omitted) is called once per process with a
// stronger hash: the driver compares it between base and head to catch a
// change that alters results.
//
// Queries and addMapping() arguments come from benchmarks/helpers.js, not
// from the library under test, so both sides get identical inputs. `lib` is
// the library itself, loaded from the path the driver passes to the worker.

const path = require('path');
const {
  random,
  hashString,
  mixResult,
  mixMapping,
  pickSegments,
  hasSource,
  pickOriginalLines,
  addMappingArgs,
  buildIndexedMap,
} = require('./helpers');

const QUERIES = 10000;
const ALL_POSITIONS_QUERIES = 1000;

// run() does every lookup with a cheap hash; checksum() hashes the full
// JSON of every result.
function lookups(lookup, queries) {
  return {
    run() {
      let h = 0;
      for (let i = 0; i < queries.length; i++) {
        h = mixResult(h, lookup(queries[i]));
      }
      return h;
    },
    checksum() {
      let h = 0;
      for (const query of queries) {
        h = hashString(h, JSON.stringify(lookup(query)));
      }
      return h;
    },
  };
}

function parsedConsumer(lib, fixture) {
  const smc = new lib.SourceMapConsumer(fixture.map);
  smc.originalPositionFor({ line: 1, column: 0 });
  return smc;
}

function parsedIndexedConsumer(lib, indexedMap) {
  const smc = new lib.SourceMapConsumer(indexedMap);
  for (const s of indexedMap.sections) {
    smc.originalPositionFor({
      line: s.offset.line + 1,
      column: s.offset.column,
    });
  }
  return smc;
}

// Every mapping of a freshly parsed consumer, in both orders.
function parsedMappingsChecksum(lib, map) {
  const smc = new lib.SourceMapConsumer(map);
  let h = 0;
  smc.eachMapping((m) => {
    h = mixMapping(h, m, true);
  });
  smc.eachMapping(
    (m) => {
      h = mixMapping(h, m, true);
    },
    null,
    lib.SourceMapConsumer.ORIGINAL_ORDER
  );
  return h;
}

function buildGenerator(lib, fixture, args) {
  const generator = new lib.SourceMapGenerator({
    file: fixture.map.file,
    sourceRoot: fixture.map.sourceRoot,
  });
  for (let i = 0; i < args.length; i++) generator.addMapping(args[i]);
  return generator;
}

// Keeps the last built object reachable, so building it can't be optimized
// away.
let keep;

const CASES = [
  {
    name: 'parse',
    description:
      'new SourceMapConsumer(object) + the first originalPositionFor(), which parses the mappings',
    setup(lib, fixture) {
      const { SourceMapConsumer } = lib;
      const { map } = fixture;
      const first = { line: 1, column: 0 };
      return {
        run() {
          const smc = new SourceMapConsumer(map);
          return mixResult(0, smc.originalPositionFor(first));
        },
        checksum: () => parsedMappingsChecksum(lib, map),
      };
    },
  },
  {
    name: 'parse-both',
    description:
      'parse, then the first generatedPositionFor(), which needs the original-order index',
    setup(lib, fixture) {
      const { SourceMapConsumer } = lib;
      const { map } = fixture;
      const first = { line: 1, column: 0 };
      const firstOriginal = pickSegments(
        fixture.lines,
        1,
        undefined,
        hasSource
      ).map(([, s]) => ({
        source: map.sources[s[1]],
        line: s[2] + 1,
        column: s[3],
      }))[0];
      return {
        run() {
          const smc = new SourceMapConsumer(map);
          const h = mixResult(0, smc.originalPositionFor(first));
          return mixResult(h, smc.generatedPositionFor(firstOriginal));
        },
        checksum: () => parsedMappingsChecksum(lib, map),
      };
    },
  },
  {
    name: 'construct',
    description:
      'new SourceMapConsumer(object) alone, which leaves the mappings unparsed',
    setup(lib, fixture) {
      const { SourceMapConsumer } = lib;
      const { map } = fixture;
      return {
        run() {
          const smc = new SourceMapConsumer(map);
          return smc.sources.length;
        },
        checksum() {
          return hashString(
            0,
            JSON.stringify(new SourceMapConsumer(map).sources)
          );
        },
      };
    },
  },
  {
    name: 'opf-random',
    description: `originalPositionFor() × ${QUERIES} random generated positions`,
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const queries = pickSegments(fixture.lines, QUERIES, random(1)).map(
        ([line, s]) => ({ line: line + 1, column: s[0] })
      );
      return lookups((q) => smc.originalPositionFor(q), queries);
    },
  },
  {
    name: 'opf-lub-random',
    description: `originalPositionFor() with LEAST_UPPER_BOUND × ${QUERIES} random generated positions`,
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const bias = lib.SourceMapConsumer.LEAST_UPPER_BOUND;
      const queries = pickSegments(fixture.lines, QUERIES, random(1)).map(
        ([line, s]) => ({ line: line + 1, column: s[0], bias })
      );
      return lookups((q) => smc.originalPositionFor(q), queries);
    },
  },
  {
    name: 'opf-ascending',
    description: `originalPositionFor() × ${QUERIES} generated positions in ascending order`,
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const queries = pickSegments(fixture.lines, QUERIES).map(([line, s]) => ({
        line: line + 1,
        column: s[0],
      }));
      return lookups((q) => smc.originalPositionFor(q), queries);
    },
  },
  {
    name: 'gpf-random',
    description: `generatedPositionFor() × ${QUERIES} random original positions`,
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const { sources } = fixture.map;
      const queries = pickSegments(
        fixture.lines,
        QUERIES,
        random(2),
        hasSource
      ).map(([, s]) => ({
        source: sources[s[1]],
        line: s[2] + 1,
        column: s[3],
      }));
      return lookups((q) => smc.generatedPositionFor(q), queries);
    },
  },
  {
    name: 'agpf-random',
    description: `allGeneratedPositionsFor() × ${ALL_POSITIONS_QUERIES} random original lines`,
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const { sources } = fixture.map;
      const queries = pickOriginalLines(
        fixture.lines,
        ALL_POSITIONS_QUERIES,
        random(3)
      ).map(([source, line]) => ({ source: sources[source], line: line + 1 }));
      return lookups((q) => smc.allGeneratedPositionsFor(q), queries);
    },
  },
  {
    name: 'each-generated',
    description: 'eachMapping() in generated order',
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      return {
        run() {
          let h = 0;
          smc.eachMapping((m) => {
            h = mixMapping(h, m, false);
          });
          return h;
        },
        checksum() {
          let h = 0;
          smc.eachMapping((m) => {
            h = mixMapping(h, m, true);
          });
          return h;
        },
      };
    },
  },
  {
    name: 'each-original',
    description: 'eachMapping() in original order',
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      const order = lib.SourceMapConsumer.ORIGINAL_ORDER;
      return {
        run() {
          let h = 0;
          smc.eachMapping(
            (m) => {
              h = mixMapping(h, m, false);
            },
            null,
            order
          );
          return h;
        },
        checksum() {
          let h = 0;
          smc.eachMapping(
            (m) => {
              h = mixMapping(h, m, true);
            },
            null,
            order
          );
          return h;
        },
      };
    },
  },
  {
    name: 'add-mapping',
    description:
      'new SourceMapGenerator() + addMapping() for every segment, in generated order',
    setup(lib, fixture) {
      const args = addMappingArgs(fixture);
      return {
        run() {
          keep = buildGenerator(lib, fixture, args);
          return args.length;
        },
        checksum() {
          return hashString(0, buildGenerator(lib, fixture, args).toString());
        },
      };
    },
  },
  {
    name: 'to-string',
    description: 'toString() of a generator holding every segment',
    setup(lib, fixture) {
      const generator = buildGenerator(lib, fixture, addMappingArgs(fixture));
      return {
        run() {
          return generator.toString().length;
        },
        checksum() {
          return hashString(0, generator.toString());
        },
      };
    },
  },
  {
    name: 'from-source-map',
    description: 'SourceMapGenerator.fromSourceMap() of a parsed consumer',
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      return {
        run() {
          keep = lib.SourceMapGenerator.fromSourceMap(smc);
          return 1;
        },
        checksum() {
          return hashString(
            0,
            lib.SourceMapGenerator.fromSourceMap(smc).toString()
          );
        },
      };
    },
  },
  {
    name: 'apply-source-map',
    description:
      'applySourceMap() of a parsed consumer onto a generator with one mapping per segment',
    setup(lib, fixture) {
      const smc = parsedConsumer(lib, fixture);
      // An outer map whose every mapping points at the same position in
      // intermediate.js, the file the fixture maps.
      const args = [];
      fixture.lines.forEach((segments, line) => {
        for (const s of segments) {
          const position = { line: line + 1, column: s[0] };
          args.push({
            generated: position,
            original: position,
            source: 'intermediate.js',
          });
        }
      });
      // The sourceRoot and the map path make applySourceMap() rewrite every
      // source through util.join() and util.relative().
      const apply = () => {
        const generator = new lib.SourceMapGenerator({
          file: 'out.js',
          sourceRoot: 'http://example.com/app/',
        });
        for (let i = 0; i < args.length; i++) generator.addMapping(args[i]);
        generator.applySourceMap(
          smc,
          'intermediate.js',
          'http://example.com/app/maps'
        );
        return generator;
      };
      return {
        run() {
          keep = apply();
          return 1;
        },
        checksum() {
          return hashString(0, apply().toString());
        },
      };
    },
  },
  {
    name: 'indexed-each',
    description:
      'new SourceMapConsumer(indexedMap) + eachMapping() in generated order',
    setup(lib, fixture) {
      const { SourceMapConsumer } = lib;
      const indexedMap = buildIndexedMap(fixture);
      return {
        run() {
          const smc = new SourceMapConsumer(indexedMap);
          let h = 0;
          smc.eachMapping((m) => {
            h = mixMapping(h, m, false);
          });
          return h;
        },
        checksum: () => parsedMappingsChecksum(lib, indexedMap),
      };
    },
  },
  {
    name: 'indexed-opf-random',
    description: `originalPositionFor() × ${QUERIES} random positions on an IndexedSourceMapConsumer`,
    setup(lib, fixture) {
      const indexedMap = buildIndexedMap(fixture);
      const smc = parsedIndexedConsumer(lib, indexedMap);
      const queries = pickSegments(fixture.lines, QUERIES, random(1)).map(
        ([line, s]) => ({ line: line + 1, column: s[0] })
      );
      return lookups((q) => smc.originalPositionFor(q), queries);
    },
  },
  {
    name: 'indexed-opf-ascending',
    description: `originalPositionFor() × ${QUERIES} ascending positions on an IndexedSourceMapConsumer`,
    setup(lib, fixture) {
      const indexedMap = buildIndexedMap(fixture);
      const smc = parsedIndexedConsumer(lib, indexedMap);
      const queries = pickSegments(fixture.lines, QUERIES).map(([line, s]) => ({
        line: line + 1,
        column: s[0],
      }));
      return lookups((q) => smc.originalPositionFor(q), queries);
    },
  },
  {
    name: 'indexed-gpf-random',
    description: `generatedPositionFor() × ${QUERIES} random original positions on an IndexedSourceMapConsumer`,
    setup(lib, fixture) {
      const indexedMap = buildIndexedMap(fixture);
      const smc = new lib.SourceMapConsumer(indexedMap);
      const { sources } = fixture.map;
      const queries = pickSegments(
        fixture.lines,
        QUERIES,
        random(2),
        hasSource
      ).map(([, s]) => ({
        source: sources[s[1]],
        line: s[2] + 1,
        column: s[3],
      }));
      if (queries.length > 0) smc.generatedPositionFor(queries[0]);
      return lookups((q) => smc.generatedPositionFor(q), queries);
    },
  },
];

exports.CASES = CASES;
exports.load = (libPath) => require(path.resolve(libPath));
