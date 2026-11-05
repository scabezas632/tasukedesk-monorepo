import { describe, expect, it } from 'vitest';
import { LAYERS, over, paletteOf, ratio, strokeOf, THEMES } from './theme-palette';

const SEALS = ['new', 'open', 'waiting', 'hold', 'solved', 'closed'] as const;
const TAPES = ['urgent', 'high', 'normal', 'low'] as const;
const TAGS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const;

describe.each(THEMES)('the colors as text and graphics, in the %s theme', (theme) => {
  const { hex, raw } = paletteOf(theme);

  // The word beside a row seal is body text (--text-sm) in the seal's own color: AA is 4.5:1 on every ground a row can have.
  it.each(SEALS)('keeps the word of the %s seal at 4.5:1 or more on every layer', (tone) => {
    const ink = hex(`--seal-${tone}`);
    expect(ink).not.toBe('');
    for (const ground of LAYERS) expect(ratio(ink, hex(ground)), `${tone} on ${ground}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(TAPES)('keeps the code of the %s tape at 4.5:1 or more, the tape composited over every layer', (tape) => {
    const color = hex(`--triage-${tape}`);
    const ink = hex(`--triage-${tape}-ink`);
    expect(color).not.toBe('');
    expect(ink).not.toBe('');
    for (const ground of LAYERS) {
      expect(ratio(ink, over(color, Number(raw('--tape-alpha')), hex(ground))), `${tape} over ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the words on the action at 4.5:1, at rest and under the pointer', () => {
    expect(ratio(hex('--color-action-ink'), hex('--color-action'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-action-ink'), hex('--color-action-hover'))).toBeGreaterThanOrEqual(4.5);
  });

  // A link, a tab, a quiet button and a thin line in the action colour use the action text (ADR-0100): the action fill is not a text colour in dark.
  it.each(LAYERS)('keeps a link in the action text at 4.5:1 and the focus ring at 3:1 on %s', (layer) => {
    expect(ratio(hex('--color-action-text'), hex(layer)), 'link').toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-focus'), hex(layer)), 'focus').toBeGreaterThanOrEqual(3);
  });

  // The ring is drawn off the control by --focus-offset, so around a filled action it lies on the layer, never on the fill (in light the two are the same indigo).
  it.each(LAYERS)('draws the focus ring around a filled action on %s, where it lies on the layer', (layer) => {
    expect(raw('--focus-offset')).toMatch(/^[1-9]\d*px$/);
    expect(ratio(hex('--color-action'), hex('--color-action-ink')), 'the words of the button').toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-focus'), hex(layer)), 'the ring on the layer').toBeGreaterThanOrEqual(3);
  });

  it('keeps the words of a toast at 4.5:1: the surface on the ink', () => {
    expect(ratio(hex('--color-surface'), hex('--color-ink'))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps the words of the rail at 4.5:1 and its focus ring at 3:1', () => {
    expect(ratio(hex('--color-rail-ink'), hex('--color-rail'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-rail-muted'), hex('--color-rail'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--color-focus-on-rail'), hex('--color-rail'))).toBeGreaterThanOrEqual(3);
  });

  it('keeps the writing of an internal note at 4.5:1 on its card', () => {
    expect(ratio(hex('--note-ink'), hex('--note-bg'))).toBeGreaterThanOrEqual(4.5);
    expect(ratio(hex('--note-text'), hex('--note-bg'))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(TAGS)('keeps the %s tag mark at 3:1 on the surface and on the sunken chip', (tag) => {
    const mark = hex(`--color-tag-${tag}`);
    expect(mark).not.toBe('');
    for (const ground of ['--color-surface', '--color-surface-sunken'] as const) expect(ratio(mark, hex(ground)), ground).toBeGreaterThanOrEqual(3);
  });

  it('keeps the chevron of a select at 3:1 on the control and on the rail', () => {
    expect(ratio(strokeOf(raw('--chevron-down')), hex('--color-surface'))).toBeGreaterThanOrEqual(3);
    expect(ratio(strokeOf(raw('--chevron-down-on-rail')), hex('--color-rail'))).toBeGreaterThanOrEqual(3);
  });
});

describe('the graphics that only the dark theme holds to 3:1', () => {
  const { hex, raw } = paletteOf('dark');

  it('keeps the edge of an internal note visible on its card', () => {
    expect(ratio(hex('--note-line'), hex('--note-bg'))).toBeGreaterThanOrEqual(3);
  });

  it('keeps the edge of a control on the rail visible, composited over the rail', () => {
    const [, r, g, b, alpha] = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(raw('--color-rail-edge')) ?? [];
    const edge = `#${[r, g, b].map((value) => Number(value).toString(16).padStart(2, '0')).join('')}`;
    expect(ratio(over(edge, Number(alpha), hex('--color-rail')), hex('--color-rail'))).toBeGreaterThanOrEqual(3);
  });

  it.each(['--color-surface-pane', '--color-surface-pop', '--color-selected'] as const)('keeps every tag mark at 3:1 on %s, where the chips of an open ticket or a menu lie', (layer) => {
    for (const tag of TAGS) expect(ratio(hex(`--color-tag-${tag}`), hex(layer)), tag).toBeGreaterThanOrEqual(3);
  });
});
