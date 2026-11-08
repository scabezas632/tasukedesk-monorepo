import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { declarationsOf, findFilledActionFocus, keepsRingOff, stylesOf } from '../../../../shared/action-roles';
import { AGENT_HUES } from '../../../utils/agent-hue';
import { LAYERS, over, paletteOf, ratio, rootTokens, strokeOf, THEMES } from './theme-palette';

const APP = fileURLToPath(new URL('../../../', import.meta.url));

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

  // The accepted pair (ADR-0100): the ring against the action fill is 1:1 in light (one indigo) and 2.49:1 in dark. Neither is drawn, because the ring is never on the fill: it lies past
  // --focus-offset, on the layer (the specs below read the stylesheets, and design.spec.ts the computed ring of the catalog's filled controls), where it holds 3:1 or more.
  it('accepts the focus ring against the action fill only because the ring never lies on it', () => {
    expect(ratio(hex('--color-focus'), hex('--color-action'))).toBeCloseTo(theme === 'light' ? 1 : 2.49, 2);
    expect(raw('--focus-offset')).toMatch(/^[1-9]\d*px$/);
  });

  // The toast's words are --color-toast-ink, an alias of the surface written on :root, so it holds the base surface wherever the toast sits: a layer that lifts --color-surface on itself
  // (a dialog, the pane) never reaches it.
  it('keeps the words of a toast at 4.5:1: the base surface on the ink', () => {
    expect(rootTokens().get('--color-toast-ink')).toBe('var(--color-surface)');
    expect(hex('--color-toast-ink')).toBe(hex('--color-surface'));
    expect(ratio(hex('--color-toast-ink'), hex('--color-ink'))).toBeGreaterThanOrEqual(4.5);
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

  // ADR-0102 §2.6: the initials of an agent are text in their tone's ink on its fill (10px bold in a list, 24px in the profile): AA asks 4.5:1. The edge is what tells the disc from
  // what it lies on, a graphic: 3:1 on every layer a mark can lie on (a row, a selected row, a menu, a dialog, the pane, the canvas).
  it.each(AGENT_HUES)('keeps the initials of the %s agent tone at 4.5:1 on its fill, and its edge at 3:1 on every layer', (hue) => {
    const [fill, ink, edge] = (['fill', 'ink', 'edge'] as const).map((part) => hex(`--color-agent-${hue}-${part}`));
    expect([fill, ink, edge], 'six-digit hex tokens').not.toContain('');
    expect(ratio(ink!, fill!), 'initials on the fill').toBeGreaterThanOrEqual(4.5);
    for (const layer of LAYERS) expect(ratio(edge!, hex(layer)), `edge on ${layer}`).toBeGreaterThanOrEqual(3);
  });

  it.each(AGENT_HUES)('keeps the %s agent mark visible on the rail, by its fill or by its edge', (hue) => {
    const rail = hex('--color-rail');
    const fill = hex(`--color-agent-${hue}-fill`);
    const edge = hex(`--color-agent-${hue}-edge`);
    expect(Math.max(ratio(fill, rail), ratio(edge, rail))).toBeGreaterThanOrEqual(3);
  });

  it('gives each of the eight agent tones a fill of its own', () => {
    expect(new Set(AGENT_HUES.map((hue) => hex(`--color-agent-${hue}-fill`))).size).toBe(AGENT_HUES.length);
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

/**
 * Where the focus ring of a control filled with the action lies: past --focus-offset, on the layer, so the 2.49:1 ring-on-fill pair of dark is never drawn. Read from the stylesheets: every focus
 * rule of every component and stylesheet whose subject names a class of a filled rule (or the BEM block of its modifier), under any ancestor, or names no class at all. Not seen: a class a
 * template adds beside the filled one; the browser check of design.spec.ts reads the computed ring of the catalog's filled controls for that.
 */
describe('the focus ring of a control filled with the action', () => {
  const filled = findFilledActionFocus(APP);

  it('is found on the filled controls of the panel, the action button among them', () => {
    expect(filled.map(({ file, filled: selector }) => `${file} ${selector}`)).toContain('components/ui/UiButton.vue .btn--action');
  });

  it('is not pulled in by any focus rule of any stylesheet that can reach a filled control: no zero or negative offset, no inset ring', () => {
    const inset = filled.flatMap(({ file, filled: selector, rings }) =>
      rings.filter((ring) => ring.insetShadow || (ring.offset !== undefined && !keepsRingOff(ring.offset))).map((ring) => `${file} ${selector}: ${ring.file} ${ring.selector} ${ring.offset ?? 'inset shadow'}`),
    );
    expect(inset).toEqual([]);
  });

  it('otherwise takes the panel ring, drawn at --focus-offset', () => {
    const base = declarationsOf(readFileSync(`${APP}assets/css/base.css`, 'utf8'), 'assets/css/base.css').filter(({ selector }) => selector === ':focus-visible');
    expect(base.find(({ property }) => property === 'outline-offset')?.value).toBe('var(--focus-offset)');
    expect(base.find(({ property }) => property === 'outline')?.value).toBe('var(--focus-ring)');
  });
});

/** The tokens a component sets on itself for its children: a ring is one of the two focus colours, and the toast's words never follow a lifted surface. */
describe('the colours a component sets for what lies in it', () => {
  const overrides = stylesOf(APP).flatMap(({ file, source }) => declarationsOf(source, file).map((declaration) => ({ file, ...declaration })));

  it('rings with the focus of the rail or of the surfaces, never with another colour', () => {
    const rings = overrides.filter(({ property }) => property === '--color-focus');
    expect(rings.length).toBeGreaterThan(0);
    expect(rings.filter(({ value }) => !['var(--color-focus-on-rail)', 'var(--color-focus-on-surface)'].includes(value)).map(({ file, selector, value }) => `${file} ${selector}: ${value}`)).toEqual([]);
  });

  it('writes the words of a toast in the toast ink', () => {
    const toast = overrides.filter(({ file, selector }) => file === 'components/ui/UiToastRegion.vue' && selector === '.toast');
    expect(toast.find(({ property }) => property === 'color')?.value).toBe('var(--color-toast-ink)');
  });
});
