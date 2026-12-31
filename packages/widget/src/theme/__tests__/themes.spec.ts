// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { coverStyles } from '../../elements/academy-cover.js';
import { calloutColors, doneColor, serviceColors, theme } from '../theme.js';

type Rgb = readonly [number, number, number];

const css = theme.cssText;
const DARK_SELECTOR = ":host([theme='dark'])";

/** The declarations of the first rule that opens with `opening`. */
function declarations(opening: string): string {
  const start = css.indexOf(`${opening} {`);
  expect(start, opening).toBeGreaterThanOrEqual(0);
  const body = start + opening.length + 2;
  return css.slice(body, css.indexOf('}', body)).trim();
}

function value(block: string, token: string): string {
  const found = new RegExp(`${token}:\\s*([^;]+);`).exec(block)?.[1];
  if (found === undefined) throw new Error(`${token} is not declared`);
  return found.trim();
}

function rgb(hex: string): Rgb {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (match === null) throw new Error(`${hex} is not a six-digit colour`);
  return [Number.parseInt(match[1] as string, 16), Number.parseInt(match[2] as string, 16), Number.parseInt(match[3] as string, 16)];
}

const luminance = (color: Rgb): number => {
  const [r, g, b] = color.map((channel) => channel / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
/** `color-mix(in srgb, a p%, b)`, as browsers compute it: per gamma-encoded channel. */
const mix = (a: Rgb, b: Rgb, share: number): Rgb => a.map((channel, index) => Math.round(channel * share + (b[index] ?? 0) * (1 - share))) as unknown as Rgb;

/** The share of the first colour in a mix written by the theme, read from the CSS so the test follows what ships. */
function share(declaration: string, first: string, second: string): number {
  const found = new RegExp(`color-mix\\(in srgb, var\\(${first}\\) (\\d+)%, var\\(${second}\\)\\)`).exec(declaration)?.[1];
  if (found === undefined) throw new Error(`${declaration} is not a mix of ${first} and ${second}`);
  return Number(found) / 100;
}

function palette(block: string, fixedFrom: string) {
  const ink = rgb(value(block, '--_default-ink'));
  const surface = rgb(value(block, '--_default-surface'));
  const accent = rgb(value(block, '--_default-accent'));
  const accentInk = rgb(value(block, '--_default-accent-ink'));
  const danger = rgb(value(fixedFrom, '--_danger'));
  const seal = rgb(value(fixedFrom, '--_seal'));
  const base = declarations(':host');
  const neutral = (token: string): Rgb => mix(ink, surface, share(value(base, token), '--_ink', '--_surface'));
  return {
    ink,
    surface,
    accent,
    accentInk,
    danger,
    seal,
    muted: neutral('--_muted'),
    line: neutral('--_line'),
    edge: neutral('--_edge'),
    sunken: neutral('--_sunken'),
    hover: neutral('--_hover'),
    ground: neutral('--_ground'),
    // ADR-0107 point 3: the tint of the one status that asks something of the customer, the accent mixed into the surface.
    statusTint: mix(accent, surface, share(value(base, '--_status-tint'), '--_accent', '--_surface')),
    // The customer's own message cards in the history: the accent mixed into the surface, a step stronger than the status tint; their muted text is mixed over it.
    customerTint: mix(accent, surface, share(value(base, '--_customer-tint'), '--_accent', '--_surface')),
    // ADR-0107 point 2: with no --tasuke-header-* the header is the accent with its ink.
    get customerMuted(): Rgb {
      return mix(ink, this.customerTint, share(value(base, '--_customer-muted'), '--_ink', '--_customer-tint'));
    },
    headerBg: accent,
    headerInk: accentInk,
    headerHover: mix(accentInk, accent, share(value(base, '--_header-hover'), '--_header-ink', '--_header-bg')),
    accentHover: mix(accent, ink, share(value(base, '--_accent-hover'), '--_accent', '--_ink')),
    selection: mix(accent, surface, share(value(declarations('::selection'), 'background'), '--_accent', '--_surface')),
  };
}

type Palette = ReturnType<typeof palette>;

const TEXT = 4.5;
const GRAPHIC = 3;
// Every pair the widget draws: foreground, background, what it is and the threshold it owes (WCAG 1.4.3 and 1.4.11).
const PAIRS: ReadonlyArray<readonly [keyof Palette, keyof Palette, string, number]> = [
  ['ink', 'surface', 'text', TEXT],
  ['ink', 'sunken', 'text in a sunken block', TEXT],
  ['ink', 'hover', 'text on a hovered row', TEXT],
  ['ink', 'ground', 'text on the ground of the panel', TEXT],
  ['ink', 'statusTint', 'the status that waits for the customer', TEXT],
  ['ink', 'customerTint', "the customer's message card", TEXT],
  ['customerMuted', 'customerTint', "the date on the customer's message card", TEXT],
  ['accent', 'customerTint', "a link on the customer's message card", TEXT],
  ['accent', 'surface', 'a link', TEXT],
  ['accent', 'ground', 'a link on the ground of the panel', TEXT],
  ['accent', 'hover', 'a link on a hovered row', TEXT],
  ['accentInk', 'accent', 'text on an action', TEXT],
  ['accentInk', 'accentHover', 'text on a hovered action', TEXT],
  ['danger', 'surface', 'a field error', TEXT],
  ['danger', 'sunken', 'an error in a sunken block', TEXT],
  ['muted', 'surface', 'muted text', TEXT],
  ['muted', 'sunken', 'muted text in a sunken block', TEXT],
  ['muted', 'hover', 'muted text on a hovered row', TEXT],
  ['muted', 'ground', 'muted text on the ground of the panel', TEXT],
  ['headerInk', 'headerBg', 'the text of the header', TEXT],
  ['headerInk', 'headerHover', 'a hovered button in the header', TEXT],
  ['headerInk', 'headerBg', 'the focus ring in the header', GRAPHIC],
  ['ink', 'selection', 'selected text', TEXT],
  ['edge', 'surface', 'the edge of a field', GRAPHIC],
  ['edge', 'ground', 'the edge of a field on the ground of the panel', GRAPHIC],
  ['accent', 'statusTint', 'the edge of the status that waits for the customer', GRAPHIC],
  ['seal', 'surface', 'the solved seal', GRAPHIC],
  ['accent', 'surface', 'the focus ring', GRAPHIC],
];

const light = declarations(':host');
const dark = declarations(DARK_SELECTOR);
const themes = { light: palette(light, light), dark: palette(dark, dark) };

describe('themes', () => {
  it.each(Object.keys(themes) as Array<keyof typeof themes>)('keep every colour pair of the %s theme above its threshold', (name) => {
    const colours = themes[name];
    const failures = PAIRS.filter(([foreground, background, , threshold]) => contrast(colours[foreground], colours[background]) < threshold).map(
      ([foreground, background, use]) => `${foreground} on ${background} (${use}): ${contrast(colours[foreground], colours[background]).toFixed(2)}`,
    );
    expect(failures).toEqual([]);
  });

  // The portal of the academy (ADR-0176 §3) tells its sections apart by their ground: darker than that of the panel, with a line that is seen around each card.
  it.each(Object.keys(themes) as Array<keyof typeof themes>)('tell the sections of the portal apart in the %s theme, and keep its text above its threshold', (name) => {
    const { ink, surface, muted } = themes[name];
    const portal = (token: string): Rgb => mix(ink, surface, share(value(coverStyles.cssText, token), '--_ink', '--_surface'));
    const [ground, edge] = [portal('--_ground'), portal('--_card-edge')];
    expect([contrast(ink, ground), contrast(muted, ground)].map((ratio) => ratio >= TEXT)).toEqual([true, true]);
    expect(contrast(surface, ground)).toBeGreaterThan(1.25);
    expect(contrast(edge, surface)).toBeGreaterThan(2);
  });

  // ADR-0186: what is done is said in green on a card, and its check is of the card on it.
  it.each(Object.keys(themes) as Array<keyof typeof themes>)('read what is done in the portal in the %s theme', (name) => {
    const { ink, surface } = themes[name];
    const [, hue, part] = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, var\(--_ink\)\)$/.exec(value(doneColor().cssText, '--_done')) ?? [];
    expect(contrast(mix(rgb(hue as string), ink, Number(part) / 100), surface)).toBeGreaterThanOrEqual(TEXT);
  });

  // A warning and a tip of an article have a ground of their own in the portal (ADR-0186).
  it.each(Object.keys(themes) as Array<keyof typeof themes>)('read a warning and a tip of an article in the %s theme, and tell them apart', (name) => {
    const { ink, surface } = themes[name];
    const mixed = (sheet: string, token: string, base: Rgb): Rgb => {
      const [, hue, part] = /^color-mix\(in srgb, (#[0-9a-f]{6}) (\d+)%, var\(--_(?:surface|ink)\)\)$/.exec(value(sheet, token)) ?? [];
      return mix(rgb(hue as string), base, Number(part) / 100);
    };
    const [warning, tip] = ['--_warning-tint', '--_tip-tint'].map((token) => mixed(calloutColors().cssText, token, surface)) as [Rgb, Rgb];
    for (const [ground, icon] of [[warning, mixed(calloutColors().cssText, '--_warning-icon', ink)], [tip, mixed(doneColor().cssText, '--_done', ink)]] as const) {
      expect(contrast(ink, ground)).toBeGreaterThanOrEqual(TEXT);
      expect(contrast(icon, ground)).toBeGreaterThanOrEqual(GRAPHIC);
    }
    expect(warning).not.toEqual(tip);
  });

  it('keep what leads darker than the page in both themes, with text that is read on it', () => {
    expect([value(light, '--_lead'), value(light, '--_on-lead')]).toEqual(['var(--_ink)', 'var(--_surface)']);
    expect(value(dark, '--_on-lead')).toBe('var(--_ink)');
    const { ink, surface } = themes.dark;
    const lead = mix([0, 0, 0], surface, Number(/color-mix\(in srgb, #000000 (\d+)%, var\(--_surface\)\)/.exec(value(dark, '--_lead'))?.[1]) / 100);
    expect(luminance(lead)).toBeLessThan(luminance(surface));
    expect(contrast(ink, lead)).toBeGreaterThan(7);
  });

  it('leave the light defaults as they were', () => {
    expect(['--_default-accent', '--_default-accent-ink', '--_default-ink', '--_default-surface', '--_danger', '--_seal'].map((token) => value(light, token))).toEqual([
      '#1e3a8a',
      '#ffffff',
      '#111827',
      '#ffffff',
      '#b42318',
      '#bf3a2d',
    ]);
  });

  // ADR-0107 point 19: the product's appearance sits between the two (appearance-sheet.ts), so the host's value still wins over it.
  it('let the public properties win in every theme: a theme changes only the defaults', () => {
    for (const [token, fallback] of [
      ['--_accent', '--tasuke-accent'],
      ['--_accent-ink', '--tasuke-accent-ink'],
      ['--_ink', '--tasuke-ink'],
      ['--_surface', '--tasuke-surface'],
    ] as const) {
      const role = fallback.replace('--tasuke-', '');
      expect(value(light, token)).toBe(`var(${fallback}, var(--_product-${role}, var(--_default-${role})))`);
      expect(dark, token).not.toMatch(new RegExp(`${token}:`));
    }
    expect(dark).not.toContain('--tasuke-');
  });

  // ADR-0107 point 15: two public properties for the header, defaulting to the accent and its ink; a plain header is `--tasuke-header-bg: var(--tasuke-surface)`.
  it('fill the header with the accent and its ink unless the host sets --tasuke-header-bg and --tasuke-header-ink', () => {
    expect(value(light, '--_header-bg')).toBe('var(--tasuke-header-bg, var(--_product-header-bg, var(--_accent)))');
    expect(value(light, '--_header-ink')).toBe('var(--tasuke-header-ink, var(--_product-header-ink, var(--_accent-ink)))');
    expect(dark).not.toMatch(/--_header-/);
  });

  // ADR-0107 point 7: cards 16 and controls 12 on the Tasuke radius of 10, both derived from --tasuke-radius, so a square host (0) stays square.
  it('derive the radius of cards and controls from --tasuke-radius', () => {
    expect(value(light, '--_radius')).toBe('var(--tasuke-radius, var(--_product-radius, 10px))');
    expect(value(light, '--_radius-card')).toBe('min(var(--_radius) * 1.6, var(--_radius) + 6px)');
    expect(value(light, '--_radius-control')).toBe('min(var(--_radius) * 1.2, var(--_radius) + 2px)');
  });

  // ADR-0107 point 7: two levels of depth, a raised card (the home card, the case card) and a flat one; both cast the shadow ink of the theme.
  it('give cards two levels of depth, raised and flat', () => {
    expect(value(light, '--_elevation-raised')).toMatch(/--_shadow-ink/);
    expect(value(light, '--_elevation-flat')).toBe('0 0 0 1px var(--_line)');
  });

  it('share one dark fragment between theme="dark" and theme="auto" on a dark system, with no other dark rule', () => {
    const auto = /@media \(prefers-color-scheme: dark\) \{\s*:host\(\[theme='auto'\]\) \{([^}]*)\}\s*\}/.exec(css)?.[1];
    expect(auto?.trim()).toBe(dark);
    expect(css.match(/prefers-color-scheme/g)).toHaveLength(1);
  });

  it('never redefine a token an element reuses for itself: the launcher keeps --_edge for its own spacing', () => {
    expect(dark).not.toMatch(/--_edge:/);
  });

  it('set the colour scheme of each theme, and leave it to the page when no theme is asked for', () => {
    expect(value(dark, 'color-scheme')).toBe('dark');
    expect(value(declarations(":host([theme='light']),\n  :host([theme='auto'])"), 'color-scheme')).toBe('light');
    expect(light).not.toMatch(/color-scheme/);
  });

  it('cast the shadow in black on dark: a shadow of light ink would glow', () => {
    expect(value(light, '--_shadow-ink')).toBe('var(--_ink)');
    expect(value(dark, '--_shadow-ink')).toBe('#000000');
  });
});

// ADR-0173 §4: the tints of the incidents of the service, read from what ships, over the ink and surface of each theme.
describe('the tints of the incidents', () => {
  const service = serviceColors().cssText;
  const of = (token: string): string => value(service, token);
  /** A token of the service's sheet: a hex, or a mix of two of the tokens or a hex, as the sheet writes them. */
  const resolve = (token: string, base: Readonly<Record<string, Rgb>>): Rgb => {
    const known = base[token];
    if (known !== undefined) return known;
    const declaration = of(token);
    if (declaration.startsWith('#')) return rgb(declaration);
    const found = /^color-mix\(in srgb, (#[0-9a-f]{6}|var\((--_[\w-]+)\)) (\d+)%, var\((--_[\w-]+)\)\)$/i.exec(declaration);
    if (found === null) throw new Error(`${token}: ${declaration}`);
    const first = found[2] === undefined ? rgb(found[1] as string) : resolve(found[2], base);
    return mix(first, resolve(found[4] as string, base), Number(found[3]) / 100);
  };

  for (const [name, opening] of [['light', ':host'], ['dark', DARK_SELECTOR]] as const) {
    it(`read in ${name}: text at 4.5:1 and icons at 3:1`, () => {
      const colors = palette(declarations(opening), declarations(opening));
      const base = { '--_ink': colors.ink, '--_surface': colors.surface };
      for (const kind of ['warn', 'calm'] as const) {
        const tint = resolve(`--_${kind}-tint`, base);
        expect(contrast(colors.ink, tint), `ink on ${kind}`).toBeGreaterThanOrEqual(TEXT);
        expect(contrast(resolve(`--_${kind}-muted`, base), tint), `muted on ${kind}`).toBeGreaterThanOrEqual(TEXT);
        expect(contrast(resolve(`--_${kind}-icon`, base), tint), `icon on ${kind}`).toBeGreaterThanOrEqual(GRAPHIC);
      }
    });
  }
});
