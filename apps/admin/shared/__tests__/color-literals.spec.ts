import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { findColorLiterals, findColorLiteralsIn } from '../color-literals';

const vue = (style: string, template = '<div />') => `<script setup lang="ts">\nconst a = 1;\n</script>\n\n<template>\n  ${template}\n</template>\n\n<style scoped>\n${style}\n</style>\n`;

/** The guard of the design system: a color is a token (`var(--color-…)`), written once in `assets/css/tokens.css`; a literal in a component is a second source of truth that dark mode, contrast fixes and the rail never reach. */
describe('the color literals of a style', () => {
  it.each([
    ['a short hex color', '.a { color: #fff; }'],
    ['a long hex color', '.a { background: #e6edf9; }'],
    ['a hex color with alpha', '.a { background: #1e3a8a80; }'],
    ['an upper case hex color', '.a { color: #3F362C; }'],
    ['rgb with commas', '.a { color: rgb(17, 24, 39); }'],
    ['rgb with an alpha slash', '.a { background: rgb(255 255 255 / 0.2); }'],
    ['rgba', '.a { color: rgba(0, 0, 0, 0.5); }'],
    ['hsl', '.a { color: hsl(220 60% 20%); }'],
    ['oklch', '.a { color: oklch(40% 0.1 250); }'],
    ['a literal inside a gradient', '.a { background: var(--hatch), #ffffff; }'],
    ['a literal as the value of a custom property', '.a { --color-focus: #ffffff; }'],
  ])('finds %s in a single-file component', (_, style) => {
    expect(findColorLiterals(vue(style), 'x.vue')).toHaveLength(1);
  });

  it('says where it is: the line of the file and the literal, so a planted one is easy to find', () => {
    const found = findColorLiterals(vue('.a { color: var(--color-ink); }\n.b { color: #3f362c; }'), 'x.vue');
    expect(found).toEqual([{ line: 11, literal: '#3f362c' }]);
  });

  it('finds several, one per occurrence', () => {
    expect(findColorLiterals(vue('.a { color: #fff; background: rgb(0 0 0 / 0.5); border-color: #000; }'), 'x.vue')).toHaveLength(3);
  });

  it.each([
    ['a token', '.a { color: var(--color-ink); background: var(--hatch), var(--color-surface); }'],
    ['transparent and currentColor, which are not a palette', '.a { background: transparent; border-color: currentColor; }'],
    ['a custom property that only names a token', '.a { --color-focus: var(--color-focus-on-rail); }'],
    ['a color mixed from tokens', '.a { background: color-mix(in srgb, var(--color-rail) 80%, transparent); }'],
  ])('lets %s through', (_, style) => {
    expect(findColorLiterals(vue(style), 'x.vue')).toEqual([]);
  });

  it('reads only the style of a single-file component: an id in the template or a number in the script is not a color', () => {
    const source = `<script setup lang="ts">\nconst color = '#fff';\n</script>\n<template>\n  <input id="fade" href="#add" style="">\n</template>\n<style scoped>\n.a { color: var(--color-ink); }\n#bad { color: var(--color-ink); }\n</style>\n`;
    expect(findColorLiterals(source, 'x.vue')).toEqual([]);
  });

  it('reads the whole of a stylesheet, and an id selector is not a hex color', () => {
    expect(findColorLiterals('#bad .a { color: #fff; }\n', 'tokens.css')).toEqual([{ line: 1, literal: '#fff' }]);
    expect(findColorLiterals('#add { color: var(--color-ink); }', 'x.css')).toEqual([]);
  });

  it('is not fooled by a hex color in a comment of a style', () => {
    expect(findColorLiterals(vue('/* was #3f362c, now a token */\n.a { color: var(--color-note-text); }'), 'x.vue')).toEqual([]);
  });

  it('does not take the ids of a selector list for hex colors, however they are spelled', () => {
    const css = '.a:hover,\n#fade,\n#add:focus-visible,\nli:nth-child(2) #bad { color: var(--color-ink); }\n@media (min-width: 48rem) { #cafe .b { color: var(--color-ink); } }\n';
    expect(findColorLiterals(css, 'x.css')).toEqual([]);
    expect(findColorLiterals('#fade, .a { color: #fff; }\n', 'x.css')).toEqual([{ line: 1, literal: '#fff' }]);
  });

  it('finds a literal in a declaration inside a media query, and one after a nested block', () => {
    const css = '@media (min-width: 48rem) {\n  .a { color: #fff; }\n}\n.b { color: var(--color-ink); background: rgb(0 0 0 / 0.5); }\n';
    expect(findColorLiterals(css, 'x.css')).toEqual([{ line: 2, literal: '#fff' }, { line: 4, literal: 'rgb(' }]);
  });
});

/** The walk of the check: every component and stylesheet under the app, however deep, except the palette itself, the tests and node_modules. */
describe('the color literals of a tree of files', () => {
  const roots: string[] = [];
  afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
  const tree = (files: Record<string, string>): string => {
    const root = mkdtempSync(join(tmpdir(), 'colors-'));
    roots.push(root);
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return root;
  };
  const style = (css: string): string => `<template><div /></template>\n<style scoped>\n${css}\n</style>\n`;

  it('finds a literal planted in a folder several levels down, with its path relative to the app', () => {
    const root = tree({ 'components/deep/er/Planted.vue': style('.a { color: #ff00ff; }'), 'components/Fine.vue': style('.a { color: var(--color-ink); }') });
    expect(findColorLiteralsIn(root)).toEqual([{ file: 'components/deep/er/Planted.vue', line: 3, literal: '#ff00ff' }]);
  });

  it('reads stylesheets too, and skips the palette, the tests and node_modules', () => {
    const root = tree({
      'assets/css/tokens.css': ':root { --color-ink: #111827; }',
      'assets/css/config.css': '.a { color: #fff; }',
      'components/__tests__/Spec.vue': style('.a { color: #fff; }'),
      'node_modules/pkg/x.css': '.a { color: #fff; }',
      'utils/not-style.ts': "export const color = '#fff';",
    });
    expect(findColorLiteralsIn(root)).toEqual([{ file: 'assets/css/config.css', line: 1, literal: '#fff' }]);
  });

  it('reports in a fixed order, by name, whatever order the file system lists the entries in', () => {
    const bad = style('.a { color: #fff; }');
    const root = tree({ 'd.vue': bad, 'b/z.vue': bad, 'b/a.vue': bad, 'c.vue': bad, 'a.vue': bad });
    expect(findColorLiteralsIn(root).map((found) => found.file)).toEqual(['a.vue', 'b/a.vue', 'b/z.vue', 'c.vue', 'd.vue']);
  });

  it('says nothing for a tree with no literal', () => {
    expect(findColorLiteralsIn(tree({ 'components/A.vue': style('.a { color: var(--color-ink); }') }))).toEqual([]);
  });
});
