'use strict';

// Inputs and hashing shared by the before/after cases (cases.js) and the
// comparison cases (compare-cases.js). Inputs come from benchmarks/codec.js
// and a seeded PRNG, never from a library under test, so every library gets
// the same queries.

const { encode } = require('./codec');

// mulberry32
function random(seed) {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mix(h, x) {
  return Math.imul(h ^ x, 0x01000193) | 0;
}

function hashString(h, s) {
  if (s == null) return mix(h, -1);
  for (let i = 0; i < s.length; i++) h = mix(h, s.charCodeAt(i));
  return mix(h, s.length);
}

// Cheap enough for the timed loop: numbers and string lengths only.
function mixResult(h, r) {
  if (Array.isArray(r)) {
    h = mix(h, r.length);
    return r.length ? mixResult(h, r[0]) : h;
  }
  h = mix(h, r.line == null ? -1 : r.line);
  h = mix(h, r.column == null ? -1 : r.column);
  return mix(h, r.source == null ? -1 : r.source.length);
}

function mixMapping(h, m, full) {
  h = mix(h, m.generatedLine);
  h = mix(h, m.generatedColumn);
  h = mix(h, m.originalLine == null ? -1 : m.originalLine);
  h = mix(h, m.originalColumn == null ? -1 : m.originalColumn);
  if (!full) return h;
  return hashString(hashString(h, m.source), m.name);
}

// Picks `count` segments: at random (seeded) when `rand` is given, otherwise
// in generated order, evenly spaced. A fixture with fewer than `count`
// segments gets every segment in turn, starting over from the first, so
// every fixture gets `count` queries. Returns [lineIndex, segment] pairs.
function pickSegments(lines, count, rand, filter = () => true) {
  const lineOf = [];
  const segmentOf = [];
  for (let i = 0; i < lines.length; i++) {
    for (let j = 0; j < lines[i].length; j++) {
      if (!filter(lines[i][j])) continue;
      lineOf.push(i);
      segmentOf.push(j);
    }
  }
  const total = lineOf.length;
  const n = total === 0 ? 0 : count;
  const picked = [];
  for (let k = 0; k < n; k++) {
    const index = rand
      ? Math.floor(rand() * total)
      : total < n
        ? k % total
        : Math.floor((k * total) / n);
    picked.push([lineOf[index], lines[lineOf[index]][segmentOf[index]]]);
  }
  return picked;
}

const hasSource = (segment) => segment.length >= 4;

// Picks `count` original lines, each [source index, line index], at random
// from the distinct lines that have mappings. Picking segments instead would
// favor lines with many segments: issue-41.js.map has one line with 313k of
// its 314k segments, and allGeneratedPositionsFor() returns all of them.
function pickOriginalLines(lines, count, rand) {
  const seen = new Set();
  const distinct = [];
  for (const segments of lines) {
    for (const s of segments) {
      if (!hasSource(s)) continue;
      const key = `${s[1]}:${s[2]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      distinct.push([s[1], s[2]]);
    }
  }
  const picked = [];
  for (let k = 0; k < count && distinct.length; k++) {
    picked.push(distinct[Math.floor(rand() * distinct.length)]);
  }
  return picked;
}

// One addMapping() argument per segment, in generated order.
function addMappingArgs(fixture) {
  const { sources, names = [] } = fixture.map;
  const args = [];
  fixture.lines.forEach((segments, line) => {
    for (const s of segments) {
      const generated = { line: line + 1, column: s[0] };
      if (s.length === 1) {
        args.push({ generated });
      } else {
        args.push({
          generated,
          source: sources[s[1]],
          original: { line: s[2] + 1, column: s[3] },
          name: s.length === 5 ? names[s[4]] : undefined,
        });
      }
    }
  });
  return args;
}

// Splits a decoded fixture into an indexed source map with ~targetSections
// non-overlapping sections (both line- and column-offset) and section-local
// sources, names and re-encoded VLQ mappings.
function buildIndexedMap(fixture, targetSections = 32) {
  const { map, lines } = fixture;
  const { sources, names = [], sourceRoot, sourcesContent } = map;
  const hasContents = Array.isArray(sourcesContent);

  const flatLine = [];
  const flatSeg = [];
  for (let i = 0; i < lines.length; i++) {
    let segs = lines[i];
    for (let j = 1; j < segs.length; j++) {
      if (segs[j][0] < segs[j - 1][0]) {
        segs = segs.slice().sort((a, b) => a[0] - b[0]);
        break;
      }
    }
    for (let j = 0; j < segs.length; j++) {
      flatLine.push(i);
      flatSeg.push(segs[j]);
    }
  }

  const total = flatLine.length;
  const sections = [];
  if (total > 0) {
    const numSections = Math.min(targetSections, total);
    let start = 0;
    for (let k = 0; k < numSections && start < total; k++) {
      const targetEnd =
        k === numSections - 1
          ? total
          : Math.floor(((k + 1) * total) / numSections);
      let end = Math.max(start + 1, targetEnd);
      while (
        end < total &&
        flatLine[end] === flatLine[end - 1] &&
        flatSeg[end][0] <= flatSeg[end - 1][0]
      ) {
        end++;
      }

      const offsetLine = flatLine[start];
      const offsetColumn = flatSeg[start][0];
      const lastLine = flatLine[end - 1];
      const localLines = Array.from(
        { length: lastLine - offsetLine + 1 },
        () => []
      );
      const srcMap = new Map();
      const localSources = [];
      const localSourcesContent = hasContents ? [] : undefined;
      const nameMap = new Map();
      const localNames = [];

      for (let idx = start; idx < end; idx++) {
        const line = flatLine[idx];
        const s = flatSeg[idx];
        const localLine = line - offsetLine;
        const localCol = line === offsetLine ? s[0] - offsetColumn : s[0];
        if (s.length === 1) {
          localLines[localLine].push([localCol]);
        } else {
          let localSrc = srcMap.get(s[1]);
          if (localSrc === undefined) {
            localSrc = localSources.length;
            srcMap.set(s[1], localSrc);
            localSources.push(sources[s[1]]);
            if (hasContents) {
              const c = sourcesContent[s[1]];
              localSourcesContent.push(c === undefined ? null : c);
            }
          }
          if (s.length >= 5) {
            let localName = nameMap.get(s[4]);
            if (localName === undefined) {
              localName = localNames.length;
              nameMap.set(s[4], localName);
              localNames.push(names[s[4]]);
            }
            localLines[localLine].push([
              localCol,
              localSrc,
              s[2],
              s[3],
              localName,
            ]);
          } else {
            localLines[localLine].push([localCol, localSrc, s[2], s[3]]);
          }
        }
      }

      const sectionMap = {
        version: 3,
        sources: localSources,
        names: localNames,
        mappings: encode(localLines),
      };
      if (sourceRoot !== undefined) sectionMap.sourceRoot = sourceRoot;
      if (localSourcesContent !== undefined) {
        sectionMap.sourcesContent = localSourcesContent;
      }
      sections.push({
        offset: { line: offsetLine, column: offsetColumn },
        map: sectionMap,
      });
      start = end;
    }
  }

  const indexed = { version: 3, sections };
  if (map.file !== undefined) indexed.file = map.file;
  return indexed;
}

module.exports = {
  random,
  mix,
  hashString,
  mixResult,
  mixMapping,
  pickSegments,
  hasSource,
  pickOriginalLines,
  addMappingArgs,
  buildIndexedMap,
};
