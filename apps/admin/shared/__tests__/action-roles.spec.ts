import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACTION_LINE_ALLOWED, findActionAsLine, findActionAsLineIn, staleAllowancesIn } from '../action-roles';

const APP = fileURLToPath(new URL('../../app', import.meta.url));
const vue = (style: string) => `<template>\n  <div />\n</template>\n\n<style scoped>\n${style}\n</style>\n`;

/** ADR-0100: `--color-action` fills what can be pressed; text and thin lines in the action colour take `--color-action-text`, because the fill reads 3.0:1 on the dark surface. */
describe('the action fill used as text or a line', () => {
  it.each([
    ['color', '.a { color: var(--color-action); }'],
    ['border-color', '.a { border-color: var(--color-action); }'],
    ['a border shorthand', '.a { border: 1px solid var(--color-action); }'],
    ['border-bottom-color', '.a { border-bottom-color: var(--color-action); }'],
    ['stroke', '.a { stroke: var(--color-action); }'],
    ['text-decoration-color', '.a { text-decoration-color: var(--color-action); }'],
    ['caret-color', '.a { caret-color: var(--color-action); }'],
    ['outline-color', '.a { outline-color: var(--color-action); }'],
    ['a mix', '.a { color: color-mix(in srgb, var(--color-action) 50%, var(--color-ink)); }'],
    ['an SVG fill', '.a { fill: var(--color-action); }'],
    ['an inset ring', '.a { box-shadow: inset 0 0 0 2px var(--color-action); }'],
    ['a value with a fallback', '.a { color: var(--color-action, #1e3a8a); }'],
    ['a value with a spaced fallback', '.a { stroke: var(--color-action , currentColor); }'],
  ])('is found as %s', (_, style) => {
    expect(findActionAsLine(vue(style), 'components/A.vue')).toEqual([{ file: 'components/A.vue', line: 6, selector: '.a', property: expect.any(String) as string }]);
  });

  it('is not found where the action fills, or where a sibling token draws the line', () => {
    const style = '.a { background: var(--color-action); color: var(--color-action-ink); border-color: var(--color-action-text); fill: var(--color-action-text); }\n.b:hover { background-color: var(--color-action-hover, var(--color-action)); }';
    expect(findActionAsLine(vue(style), 'components/A.vue')).toEqual([]);
  });

  it('names the selector of a nested rule and the line of the declaration', () => {
    const style = '.a {\n  .b {\n    color: var(--color-action);\n  }\n}';
    expect(findActionAsLine(vue(style), 'components/A.vue')).toEqual([{ file: 'components/A.vue', line: 8, selector: '.b', property: 'color' }]);
  });

  it('skips an allowed use, and only in its own file, rule and property', () => {
    const allowed = [{ file: 'components/A.vue', selector: '.a', property: 'border', reason: 'the edge of its own fill' }];
    const style = '.a { background: var(--color-action); border: 1px solid var(--color-action); color: var(--color-action); }';
    expect(findActionAsLine(vue(style), 'components/A.vue', allowed).map(({ property }) => property)).toEqual(['color']);
    expect(findActionAsLine(vue(style), 'components/B.vue', allowed).map(({ property }) => property)).toEqual(['border', 'color']);
  });

  it('is found nowhere in the panel', () => {
    expect(findActionAsLineIn(APP)).toEqual([]);
  });

  it('gives a reason for every allowed use, and keeps no allowance that matches nothing', () => {
    for (const entry of ACTION_LINE_ALLOWED) expect(entry.reason.length, `${entry.file} ${entry.selector}`).toBeGreaterThan(20);
    expect(staleAllowancesIn(APP)).toEqual([]);
  });
});
