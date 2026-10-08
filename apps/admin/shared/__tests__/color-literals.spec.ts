import { describe, expect, it } from 'vitest';
import { findColorLiterals } from '../color-literals';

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
});
