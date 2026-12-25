// The packages below run in strict mode, where writing to a read-only field
// throws instead of doing nothing.
'use strict';

/*
 * What popular packages do around the public API, copied from their code.
 *
 * Private fields aren't API, but all of these packages depend on
 * source-map-js with a caret range, so every 1.x release reaches them, their
 * old versions included. A change that fails a test here has to wait for a
 * major release.
 *
 * Who does what, why, and with which version ranges:
 * https://github.com/7rulnik/source-map-js/issues/167
 *
 * The expected results are what 1.3.0 returns.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { SourceMapConsumer, SourceMapGenerator } = require('../source-map');

// Checks toJSON() and toString(), each on a new generator: Vue only calls
// toJSON(), and a map from csso or PostCSS can go straight to toString().
function assertMap(build, expected) {
  assert.deepStrictEqual(build().toJSON(), expected);
  assert.deepStrictEqual(JSON.parse(build().toString()), expected);
}

// The same map as a plain one and as an index map with one section.
function plainAndIndexed(map) {
  const sections = [{ offset: { line: 0, column: 0 }, map }];
  return [
    ['plain map', map],
    ['index map', { version: 3, file: map.file, sections }],
  ];
}

test('Vue templates: _sources.add(), _names.add() and _mappings.add()', () => {
  // https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-core/src/codegen.ts#L256-L278
  const filename = 'App.vue';
  const source = '{{ foo }}\n   foo bar\n<p>foo';
  function build() {
    const map = new SourceMapGenerator();
    map.setSourceContent(filename, source);
    map._sources.add(filename);

    function addMapping(generated, original, name = null) {
      const { _names, _mappings } = map;
      if (name !== null && !_names.has(name)) _names.add(name);
      _mappings.add({
        originalLine: original.line,
        originalColumn: original.column - 1,
        generatedLine: generated.line,
        generatedColumn: generated.column - 1,
        source: filename,
        name,
      });
    }
    addMapping({ line: 1, column: 1 }, { line: 1, column: 1 });
    addMapping({ line: 3, column: 5 }, { line: 1, column: 4 }, 'foo');
    addMapping({ line: 3, column: 9 }, { line: 2, column: 4 });
    addMapping({ line: 3, column: 13 }, { line: 2, column: 8 }, 'bar');
    addMapping({ line: 4, column: 1 }, { line: 3, column: 1 });
    addMapping({ line: 4, column: 3 }, { line: 3, column: 4 }, 'foo');
    return map;
  }

  assertMap(build, {
    version: 3,
    sources: ['App.vue'],
    names: ['foo', 'bar'],
    mappings: 'AAAA;;IAAGA,IACA,IAAIC;AACP,EAAGD',
    sourcesContent: [source],
  });
});

test('Vue templates without mappings: _sources.add() keeps the source', () => {
  // setSourceContent() alone leaves the source and its content out.
  function build() {
    const map = new SourceMapGenerator();
    map.setSourceContent('App.vue', '<br>');
    map._sources.add('App.vue');
    return map;
  }

  assertMap(build, {
    version: 3,
    sources: ['App.vue'],
    names: [],
    mappings: '',
    sourcesContent: ['<br>'],
  });
});

test('Vue SFC blocks: _mappings.add() with file and sourceRoot set', () => {
  // https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-sfc/src/parse.ts#L357-L389
  function generateSourceMap(filename, source, generated, sourceRoot) {
    const lineOffset = 1;
    const map = new SourceMapGenerator({ file: filename, sourceRoot });
    map.setSourceContent(filename, source);
    map._sources.add(filename);
    generated.split('\n').forEach((line, index) => {
      for (let i = 0; i < line.length; i++) {
        if (!/\s/.test(line[i])) {
          map._mappings.add({
            originalLine: index + 1 + lineOffset,
            originalColumn: i,
            generatedLine: index + 1,
            generatedColumn: i,
            source: filename,
            name: null,
          });
        }
      }
    });
    return map;
  }
  const block = 'a\n\n b c';
  const source = '<style>\n' + block + '\n</style>';

  for (const sourceRoot of ['', 'src']) {
    assertMap(() => generateSourceMap('App.vue', source, block, sourceRoot), {
      version: 3,
      sources: ['App.vue'],
      names: [],
      mappings: 'AACA;;CAEC,EAAE',
      file: 'App.vue',
      sourceRoot,
      sourcesContent: [source],
    });
  }
});

// Vue's mapLines() and intlify's mapLinesColumns() end the same way: every
// source of the old map goes to _sources, then sourceRoot and file are set.
// https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-sfc/src/compileTemplate.ts#L273-L324
// https://github.com/intlify/bundle-tools/blob/6724e72091b563c3eca2c9640adcea5c9fd063d2/packages/bundle-utils/src/codegen.ts#L372-L387
function mapLines(oldMap, newMap) {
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
  oldMapConsumer.sources.forEach((sourceFile) => {
    generator._sources.add(sourceFile);
    const sourceContent = oldMapConsumer.sourceContentFor(sourceFile);
    if (sourceContent != null) {
      generator.setSourceContent(sourceFile, sourceContent);
    }
  });
  generator._sourceRoot = oldMap.sourceRoot;
  generator._file = oldMap.file;
  return generator;
}

// a.vue 11:1, then b.vue 12:3 with a name. c.vue has no mappings, and d.vue
// has no content either.
const OLD_MAP = {
  version: 3,
  sources: ['a.vue', 'b.vue', 'c.vue', 'd.vue'],
  names: ['foo'],
  mappings: 'AAUA;ECCEA',
  sourcesContent: ['a content', 'b content', 'c content', null],
};
// Line 1 to line 2, line 2 to line 1.
const NEW_MAP = {
  version: 3,
  sources: ['template'],
  names: [],
  mappings: 'AACE;AADF',
};

test('Vue and intlify: _sources.add() after addMapping(), then _sourceRoot and _file', () => {
  // The sources already added by addMapping() keep their places, and the ones
  // without mappings stay in the map.
  const oldMap = { ...OLD_MAP, file: 'a.vue', sourceRoot: '' };
  assertMap(() => mapLines(oldMap, NEW_MAP), {
    version: 3,
    sources: ['b.vue', 'a.vue', 'c.vue', 'd.vue'],
    names: ['foo'],
    mappings: 'AAWEA;ACDF',
    file: 'a.vue',
    sourceRoot: '',
    sourcesContent: ['b content', 'a content', 'c content', null],
  });
});

test('Vue and intlify: _sourceRoot and _file set to undefined', () => {
  // The old map has neither field.
  assertMap(() => mapLines(OLD_MAP, NEW_MAP), {
    version: 3,
    sources: ['b.vue', 'a.vue', 'c.vue', 'd.vue'],
    names: ['foo'],
    mappings: 'AAWEA;ACDF',
    sourcesContent: ['b content', 'a content', 'c content', null],
  });
});

test('Vue and intlify: _sourceRoot set after the sources were added', () => {
  const map = mapLines(
    { ...OLD_MAP, file: 'a.vue', sourceRoot: 'src' },
    NEW_MAP
  ).toJSON();
  // sourcesContent isn't checked: its entries are null here, because
  // _sourceRoot changed after setSourceContent(). Nobody needs that.
  delete map.sourcesContent;
  assert.deepStrictEqual(map, {
    version: 3,
    sources: ['src/b.vue', 'src/a.vue', 'src/c.vue', 'src/d.vue'],
    names: ['foo'],
    mappings: 'AAWEA;ACDF',
    file: 'a.vue',
    sourceRoot: 'src',
  });
});

test('Vue scripts with inline templates: _sources.add() before addMapping()', () => {
  // https://github.com/vuejs/core/blob/66fe123e2cf87e5e9ee752e0d90af2494ca3048c/packages/compiler-sfc/src/compileScript.ts#L1380-L1417
  const scriptMap = { ...OLD_MAP, file: 'a.vue', sourceRoot: '' };
  // The template has the script's source too, as in one .vue file.
  const templateMap = {
    version: 3,
    sources: ['a.vue'],
    names: ['bar'],
    mappings: 'AAAAA',
    sourcesContent: ['a content'],
  };
  function build() {
    const generator = new SourceMapGenerator();
    const addMapping = (map, lineOffset = 0) => {
      const consumer = new SourceMapConsumer(map);
      consumer.sources.forEach((sourceFile) => {
        generator._sources.add(sourceFile);
        const sourceContent = consumer.sourceContentFor(sourceFile);
        if (sourceContent != null) {
          generator.setSourceContent(sourceFile, sourceContent);
        }
      });
      consumer.eachMapping((m) => {
        if (m.originalLine == null) return;
        generator.addMapping({
          generated: {
            line: m.generatedLine + lineOffset,
            column: m.generatedColumn,
          },
          original: { line: m.originalLine, column: m.originalColumn },
          source: m.source,
          name: m.name,
        });
      });
    };
    addMapping(scriptMap);
    addMapping(templateMap, 2);
    generator._sourceRoot = scriptMap.sourceRoot;
    generator._file = scriptMap.file;
    return generator;
  }

  assertMap(build, {
    version: 3,
    sources: ['a.vue', 'b.vue', 'c.vue', 'd.vue'],
    names: ['foo', 'bar'],
    mappings: 'AAUA;ECCEA;ADXFC',
    file: 'a.vue',
    sourceRoot: '',
    sourcesContent: ['a content', 'b content', 'c content', null],
  });
});

test('intlify: a mapping kept after eachMapping()', async (t) => {
  // https://github.com/intlify/bundle-tools/blob/6724e72091b563c3eca2c9640adcea5c9fd063d2/packages/bundle-utils/src/codegen.ts#L313-L324
  // It keeps the first mapping and reads its positions in a later loop, so
  // every call has to get an object of its own.
  for (const [name, map] of plainAndIndexed(OLD_MAP)) {
    await t.test(name, () => {
      let first = null;
      new SourceMapConsumer(map).eachMapping((m) => {
        if (first) return;
        first = m;
      });
      assert.strictEqual(first.generatedLine, 1);
      assert.strictEqual(first.generatedColumn, 0);
      assert.strictEqual(first.originalLine, 11);
      assert.strictEqual(first.originalColumn, 0);
    });
  }
});

test('css-tree and csso: reused position objects, then _file', () => {
  // css-tree changes `original` and `generated` between addMapping() calls:
  // https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/generator/sourceMap.js
  function build() {
    const map = new SourceMapGenerator();
    const original = { line: 1, column: 0 };
    const generated = { line: 1, column: 0 };
    const activatedGenerated = { line: 1, column: 0 };
    const activatedMapping = { generated: activatedGenerated };

    map.addMapping({ source: 'in.css', original, generated });
    original.line = 2;
    original.column = 2;
    generated.column = 2;
    map.addMapping({ source: 'in.css', original, generated });
    activatedGenerated.column = 11;
    map.addMapping(activatedMapping);
    original.line = 5;
    original.column = 0;
    generated.column = 12;
    map.addMapping({ source: 'in.css', original, generated });
    activatedGenerated.column = 20;
    map.addMapping(activatedMapping);

    // csso gets the generator from css-tree, so it can't pass `file` to the
    // constructor:
    // https://github.com/css/csso/blob/1ebc6709119284e3e1cd6d0b8d6c94074bb40921/lib/index.js#L96-L99
    map._file = 'in.css';
    map.setSourceContent('in.css', 'content');
    return map;
  }

  assertMap(build, {
    version: 3,
    sources: ['in.css'],
    names: [],
    mappings: 'AAAA,EACE,S,CAGF,Q',
    file: 'in.css',
    sourcesContent: ['content'],
  });
});

test('PostCSS: one mapping object reused for every addMapping()', () => {
  // https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L165-L169
  function build() {
    const map = new SourceMapGenerator({
      file: 'out.css',
      ignoreInvalidMapping: true,
    });
    const mapping = {
      generated: { column: 0, line: 0 },
      original: { column: 0, line: 0 },
      source: '',
    };
    [
      ['a.css', 1, 0, 1, 0],
      ['a.css', 1, 4, 2, 2],
      ['b.css', 2, 0, 1, 0],
      ['<no source>', 3, 0, 1, 0],
    ].forEach(([source, line, column, originalLine, originalColumn]) => {
      mapping.generated.line = line;
      mapping.generated.column = column;
      mapping.source = source;
      mapping.original.line = originalLine;
      mapping.original.column = originalColumn;
      map.addMapping(mapping);
    });
    return map;
  }

  assertMap(build, {
    version: 3,
    sources: ['a.css', 'b.css', '<no source>'],
    names: [],
    mappings: 'AAAA,IACE;ACDF;ACAA',
    file: 'out.css',
  });
});

const PREVIOUS_MAP = {
  version: 3,
  file: 'middle.css',
  sources: ['a.scss', 'b.scss'],
  names: ['foo'],
  mappings: 'AAAA;ECCEA',
  sourcesContent: ['a content', 'b content'],
};

test('PostCSS: consumer.file = ... sets the file for fromSourceMap()', async (t) => {
  // https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L123-L129
  const { file, ...withoutFile } = PREVIOUS_MAP;
  const cases = plainAndIndexed(PREVIOUS_MAP);
  for (const [name, map] of plainAndIndexed(withoutFile)) {
    cases.push([name + ' without file', map]);
  }

  for (const [name, previous] of cases) {
    await t.test(name, () => {
      const prev = new SourceMapConsumer(JSON.stringify(previous));
      prev.file = 'out.css';
      const expected = { ...PREVIOUS_MAP, file: 'out.css' };
      assertMap(
        () =>
          SourceMapGenerator.fromSourceMap(prev, {
            ignoreInvalidMapping: true,
          }),
        expected
      );
      // PostCSS 8.4.35 and older pass no options:
      // https://github.com/postcss/postcss/blob/8.4.31/lib/map-generator.js#L98-L100
      assertMap(() => SourceMapGenerator.fromSourceMap(prev), expected);
      // PostCSS keeps the consumer and looks positions up in it later.
      assert.deepStrictEqual(
        { ...prev.originalPositionFor({ line: 2, column: 2 }) },
        { source: 'b.scss', line: 2, column: 2, name: 'foo' }
      );
    });
  }
});

test('PostCSS: a consumer passed as the previous map', async (t) => {
  // https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/previous-map.js#L133-L136
  // A consumer that isn't an instance of SourceMapConsumer would be rejected.
  for (const [name, map] of plainAndIndexed(PREVIOUS_MAP)) {
    await t.test(name, () => {
      const prev = new SourceMapConsumer(map);
      assert.ok(prev instanceof SourceMapConsumer);
      assertMap(() => SourceMapGenerator.fromSourceMap(prev), PREVIOUS_MAP);
    });
  }
});

test('PostCSS: clearing consumer.sourcesContent leaves contents out of applySourceMap()', async (t) => {
  const cases = [
    // https://github.com/postcss/postcss/blob/7c6320aa2e0b538be78d7a10e1c0668d167df1b8/lib/map-generator.js#L46-L63
    ['null', () => null],
    // PostCSS 8.4.33 and older:
    // https://github.com/postcss/postcss/blob/8.4.31/lib/map-generator.js#L51-L55
    ['an array of nulls', (contents) => contents.map(() => null)],
  ];

  for (const [name, clear] of cases) {
    await t.test(name, () => {
      function build() {
        const generator = new SourceMapGenerator({ file: 'out.css' });
        generator.addMapping({
          generated: { line: 1, column: 0 },
          original: { line: 2, column: 2 },
          source: 'middle.css',
        });
        const map = new SourceMapConsumer(JSON.stringify(PREVIOUS_MAP));
        // PostCSS only clears the contents when it sees some.
        assert.ok(map.sourcesContent);
        map.sourcesContent = clear(map.sourcesContent);
        generator.applySourceMap(map, 'middle.css', 'styles');
        return generator;
      }

      assertMap(build, {
        version: 3,
        sources: ['styles/b.scss'],
        names: ['foo'],
        mappings: 'AACEA',
        file: 'out.css',
      });
    });
  }
});

test('css-tree and Remix: imports of files inside the package', async (t) => {
  // css-tree: https://github.com/csstree/csstree/blob/8a6caba481be4cae4b0e8690af643ff8e59271f2/lib/generator/sourceMap.js#L1
  // Remix: https://github.com/remix-run/remix/blob/28ad6c994d52a862484341a0626d96fe1bef71fc/packages/node-hmr/src/register.ts#L4
  //
  // Installed as a dependency, because only an import by the package's name
  // goes through `exports` in package.json.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'source-map-js-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.symlinkSync(
    path.join(__dirname, '..'),
    path.join(dir, 'node_modules', 'source-map-js'),
    'junction'
  );

  await t.test('require()', () => {
    const file = path.join(dir, 'index.cjs');
    fs.writeFileSync(
      file,
      `exports.cssTree = require('source-map-js/lib/source-map-generator.js');
      exports.remix = require('source-map-js/source-map.js');`
    );
    const { cssTree, remix } = require(file);
    // PostCSS checks a css-tree or csso map with instanceof, so it has to be
    // the same class.
    assert.strictEqual(cssTree.SourceMapGenerator, SourceMapGenerator);
    assert.strictEqual(remix.SourceMapGenerator, SourceMapGenerator);
    assert.strictEqual(remix.SourceMapConsumer, SourceMapConsumer);
  });

  await t.test('named imports', async () => {
    // Node finds the names by reading the code, without running it, so how
    // the files write to `exports` matters.
    const file = path.join(dir, 'index.mjs');
    fs.writeFileSync(
      file,
      `export { SourceMapGenerator as cssTreeGenerator } from 'source-map-js/lib/source-map-generator.js';
      export { SourceMapConsumer, SourceMapGenerator } from 'source-map-js/source-map.js';`
    );
    const imported = await import(pathToFileURL(file).href);
    assert.strictEqual(imported.cssTreeGenerator, SourceMapGenerator);
    assert.strictEqual(imported.SourceMapGenerator, SourceMapGenerator);
    assert.strictEqual(imported.SourceMapConsumer, SourceMapConsumer);
  });
});

test('appmap-node: a subclass of SourceMapConsumer with its own field', () => {
  // https://github.com/getappmap/appmap-node/blob/4c20127acd695cc13f9480c670e1af685f24a035/src/transform.ts#L118-L124
  class CustomSourceMapConsumer extends SourceMapConsumer {
    originalSources;
    constructor(rawSourceMap) {
      super(rawSourceMap);
      this.originalSources = rawSourceMap.sources.map((s) => 'file:///' + s);
    }
  }
  const consumer = new CustomSourceMapConsumer(PREVIOUS_MAP);
  assert.deepStrictEqual(consumer.originalSources, [
    'file:///a.scss',
    'file:///b.scss',
  ]);
  assert.deepStrictEqual(
    { ...consumer.originalPositionFor({ line: 2, column: 2 }) },
    { source: 'b.scss', line: 2, column: 2, name: 'foo' }
  );
});

test('source-map-loader: await new SourceMapConsumer()', async (t) => {
  // https://github.com/webpack-contrib/source-map-loader/blob/1765214ff74f0ca89a8325cb9bdb26ef011ebef1/src/utils.js#L38-L39
  // await would call a `then` method and give its result instead.
  for (const [name, map] of plainAndIndexed(PREVIOUS_MAP)) {
    await t.test(name, async () => {
      const consumer = new SourceMapConsumer(map);
      assert.strictEqual(await consumer, consumer);
    });
  }
});
