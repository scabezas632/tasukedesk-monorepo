import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { ACTION_LINE_ALLOWED, findActionAsLine, findActionAsLineIn, findFilledActionFocus, staleAllowancesIn } from '../action-roles';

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

/** The focus rules that can reach a control filled with the action, read across every stylesheet of an app. */
describe('the focus rules of a control filled with the action', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });
  function app(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'action-focus-'));
    roots.push(root);
    for (const [file, content] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), content);
    }
    return root;
  }
  const ringsOf = (root: string): string[] => findFilledActionFocus(root).flatMap(({ filled, rings }) => rings.map((ring) => `${filled} <- ${ring.file} ${ring.selector} ${ring.offset ?? ''}`.trim()));

  it('sees a ring set in another stylesheet, under an ancestor, through the BEM block of the filled modifier', () => {
    const root = app({
      'components/Button.vue': vue('.btn--action { background: var(--color-action); }'),
      'components/Toolbar.vue': vue('.toolbar .btn:focus-visible { outline-offset: -2px; }'),
    });
    expect(ringsOf(root)).toEqual(['.btn--action <- components/Toolbar.vue .toolbar .btn:focus-visible -2px']);
  });

  it('sees a focus rule whose subject names no class, which may match the control', () => {
    const root = app({ 'components/Go.vue': vue('.go { background-color: var(--color-action, #000); }'), 'assets/css/base.css': 'button:focus-visible { outline-offset: 0; }' });
    expect(ringsOf(root)).toEqual(['.go <- assets/css/base.css button:focus-visible 0']);
  });

  it('sees an inset ring drawn with a shadow, and ignores a focus rule of another class', () => {
    const root = app({
      'components/Go.vue': vue('.go { background: var(--color-action); }\n.go:focus-visible { box-shadow: inset 0 0 0 2px var(--color-focus); }\n.row:focus-visible { outline-offset: -3px; }'),
    });
    expect(findFilledActionFocus(root)).toEqual([{ file: 'components/Go.vue', filled: '.go', rings: [{ file: 'components/Go.vue', selector: '.go:focus-visible', insetShadow: true }] }]);
  });

  it('skips what is not a control: a selection, the root', () => {
    const root = app({ 'assets/css/base.css': '::selection { background: var(--color-action); }\nhtml { background: var(--color-action); }' });
    expect(findFilledActionFocus(root)).toEqual([]);
  });
});
