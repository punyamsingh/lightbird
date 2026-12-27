import { readFileSync } from 'fs';
import { join } from 'path';
import { stripComments } from '../strip-comments';

describe('stripComments', () => {
  it('removes line, block and doc comments together with their lines', () => {
    const code = [
      '// src/config.ts',
      'class A {',
      '  /**',
      '   * Doc.',
      '   */',
      '  run() {',
      '    // why',
      '    return 1;',
      '  }',
      '}',
      '',
    ].join('\n');
    expect(stripComments(code)).toBe('class A {\n  run() {\n    return 1;\n  }\n}\n');
  });

  it('leaves text that only looks like a comment', () => {
    const code = 'const a = "https://a.test/*x*/"; const b = `// ${a} /* y */`; const c = /\\/\\/[/*]/;\n';
    expect(stripComments(code)).toBe(code);
  });

  it('keeps the comments that bundlers act on, and licence notices', () => {
    const code = [
      '/*! licence */',
      'const a = /* @__PURE__ */ new Set();',
      'const b = import(/* webpackIgnore: true */ "b");',
      'const c = import(/* @vite-ignore */ "c");',
      '',
    ].join('\n');
    expect(stripComments(code)).toBe(code);
  });

  it('keeps tokens and statements apart where a comment stood between them', () => {
    expect(stripComments('typeof/* x */a;')).toBe('typeof a;');
    expect(stripComments('a/* x\n */b')).toBe('a\nb');
  });
});

describe('published entries', () => {
  it.each(['index.js', 'index.cjs', 'search.js', 'react/index.js'])('ships %s without source comments', (file) => {
    const code = readFileSync(join(__dirname, '../dist', file), 'utf8');
    expect(stripComments(code)).toBe(code);
  });
});
