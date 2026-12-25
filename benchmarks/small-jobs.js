'use strict';

// The timed part of the cases in small-cases.js: run(lib, input) does one job
// a tool does for one map. small-cold-worker.js times the first call in a new
// process, so this file has no imports and nothing here runs at load time.
//
// Jobs return a string, a map object or a number that depends on every
// result.

// Tools set the source's content too. Real content would only add the time
// JSON.stringify() needs for a long string, the same on both sides.
const CONTENT = '/* content */';

// `mappings` in an input are flat arrays:
// [generatedLine, generatedColumn, originalLine, originalColumn, name]

// https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L154-L217
function postcssGenerator({ SourceMapGenerator }, { file, source, mappings }) {
  const generator = new SourceMapGenerator({
    file,
    ignoreInvalidMapping: true,
  });
  // One object for all the calls.
  const mapping = {
    generated: { column: 0, line: 0 },
    original: { column: 0, line: 0 },
    source: '',
  };
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    mapping.generated.line = m[0];
    mapping.generated.column = m[1];
    mapping.source = source;
    mapping.original.line = m[2];
    mapping.original.column = m[3];
    generator.addMapping(mapping);
  }
  generator.setSourceContent(source, CONTENT);
  return generator;
}

exports.build = (lib, input) => postcssGenerator(lib, input).toString();

// https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/generator/sourceMap.js
// css-tree returns the generator. The tool that called it serializes the map,
// so toString() is a part of the job here.
exports['build-css-tree'] = ({ SourceMapGenerator }, { source, mappings }) => {
  const generator = new SourceMapGenerator();
  const generated = { line: 1, column: 0 };
  const original = { line: 0, column: 0 };
  const activatedGenerated = { line: 1, column: 0 };
  const activatedMapping = { generated: activatedGenerated };
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    if (m[2] === null) {
      activatedGenerated.line = m[0];
      activatedGenerated.column = m[1];
      generator.addMapping(activatedMapping);
    } else {
      generated.line = m[0];
      generated.column = m[1];
      original.line = m[2];
      original.column = m[3];
      generator.addMapping({ source, original, generated });
    }
  }
  return generator.toString();
};

// Templates: https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-core/src/codegen.ts#L256-L278
// Blocks: https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-sfc/src/parse.ts#L357-L390
exports['build-direct'] = (
  { SourceMapGenerator },
  { options, source, mappings }
) => {
  const generator = new SourceMapGenerator(options);
  generator.setSourceContent(source, CONTENT);
  generator._sources.add(source);
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    const name = m[4];
    const { _names, _mappings } = generator;
    if (name !== null && !_names.has(name)) _names.add(name);
    _mappings.add({
      originalLine: m[2],
      originalColumn: m[3],
      generatedLine: m[0],
      generatedColumn: m[1],
      source,
      name,
    });
  }
  return generator.toJSON();
};

// https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-sfc/src/compileTemplate.ts#L273-L324
exports.merge = (
  { SourceMapConsumer, SourceMapGenerator },
  { oldMap, newMap }
) => {
  const oldMapConsumer = new SourceMapConsumer(oldMap);
  const newMapConsumer = new SourceMapConsumer(newMap);
  const generator = new SourceMapGenerator();
  newMapConsumer.eachMapping((m) => {
    if (m.originalLine == null) return;
    const original = oldMapConsumer.originalPositionFor({
      line: m.originalLine,
      column: m.originalColumn,
    });
    if (original.source == null) return;
    generator.addMapping({
      generated: { line: m.generatedLine, column: m.generatedColumn },
      original: { line: original.line, column: m.originalColumn },
      source: original.source,
      name: original.name,
    });
  });
  oldMapConsumer.sources.forEach((source) => {
    generator._sources.add(source);
    const content = oldMapConsumer.sourceContentFor(source);
    if (content != null) generator.setSourceContent(source, content);
  });
  generator._sourceRoot = oldMap.sourceRoot;
  generator._file = oldMap.file;
  return generator.toJSON();
};

exports.read = ({ SourceMapConsumer }, { text, queries }) => {
  const consumer = new SourceMapConsumer(text);
  let sum = 0;
  for (let i = 0; i < queries.length; i++) {
    const { source, line, column } = consumer.originalPositionFor(queries[i]);
    sum = (Math.imul(sum, 31) + line) | 0;
    sum = (Math.imul(sum, 31) + column) | 0;
    sum = (sum + (source === null ? -1 : source.length)) | 0;
  }
  return sum;
};

// https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L123-L129
exports['from-source-map'] = (
  { SourceMapConsumer, SourceMapGenerator },
  { file, text }
) => {
  const consumer = new SourceMapConsumer(text);
  consumer.file = file;
  return SourceMapGenerator.fromSourceMap(consumer, {
    ignoreInvalidMapping: true,
  }).toString();
};

// https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L46-L63
exports['apply-source-map'] = (lib, input) => {
  const generator = postcssGenerator(lib, input);
  const previous = new lib.SourceMapConsumer(input.text);
  generator.applySourceMap(previous, input.source, '');
  return generator.toString();
};
