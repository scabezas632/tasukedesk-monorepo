// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { anAppearance, paletteOf } from '../../elements/__tests__/support.js';
import { appearanceCss } from '../appearance-sheet.js';
import { theme } from '../theme.js';

/** The declarations of the rule whose selector is exactly `selector`, inside `css` (the first one after `from`, when given). */
function block(css: string, selector: string, from = 0): string {
  const start = css.indexOf(`${selector} {`, from);
  expect(start, `${selector} in\n${css}`).toBeGreaterThanOrEqual(0);
  const body = start + selector.length + 2;
  return css.slice(body, css.indexOf('}', body));
}
const declared = (declarations: string, name: string): string | undefined => new RegExp(`${name}:\\s*([^;]+);`).exec(declarations)?.[1]?.trim();

describe('the sheet of a product appearance (ADR-0107 points 19 and 22)', () => {
  it('writes the light colours and the radius on :host, in private names that the host\'s --tasuke-* beat', () => {
    const css = appearanceCss(anAppearance({ radius: 4 }));
    const host = block(css, ':host');
    expect(declared(host, '--_product-accent')).toBe('#0f766e');
    expect(declared(host, '--_product-accent-ink')).toBe('#ffffff');
    expect(declared(host, '--_product-ink')).toBe('#111827');
    expect(declared(host, '--_product-surface')).toBe('#ffffff');
    expect(declared(host, '--_product-radius')).toBe('4px');
    expect(css).not.toMatch(/--tasuke-/); // the public names stay the host's
  });

  it('writes the dark colours under the dark-theme selectors of ADR-0097', () => {
    const css = appearanceCss(anAppearance());
    expect(declared(block(css, ":host([theme='dark'])"), '--_product-accent')).toBe('#5eead4');
    const media = css.indexOf('@media (prefers-color-scheme: dark)');
    expect(media).toBeGreaterThanOrEqual(0);
    expect(declared(block(css, ":host([theme='auto'])", media), '--_product-accent')).toBe('#5eead4');
    expect(declared(block(css, ":host([theme='auto'])", media), '--_product-surface')).toBe('#12172b');
  });

  it('leaves out an edge and a header that only follow the other colours, so a host that changes those keeps them in step', () => {
    const css = appearanceCss(anAppearance());
    const host = block(css, ':host');
    expect(declared(host, '--_product-header-bg')).toBeUndefined();
    expect(declared(host, '--_product-header-ink')).toBeUndefined();
    expect(declared(host, '--_product-edge')).toBeUndefined();
  });

  it('writes an edge and a header of their own, and resets a light one the dark palette does not have', () => {
    const appearance = anAppearance();
    const css = appearanceCss({
      ...appearance,
      colors: { light: { ...paletteOf('#0f766e'), headerBackground: '#ffffff', headerInk: '#111827', edge: '#6b7280' }, dark: appearance.colors.dark },
    });
    const host = block(css, ':host');
    expect(declared(host, '--_product-header-bg')).toBe('#ffffff');
    expect(declared(host, '--_product-header-ink')).toBe('#111827');
    expect(declared(host, '--_product-edge')).toBe('#6b7280');
    const dark = block(css, ":host([theme='dark'])");
    expect(declared(dark, '--_product-header-bg')).toBe('initial');
    expect(declared(dark, '--_product-edge')).toBe('initial');
  });

  it('writes the highlight of the brand and what is written on it, and never takes the light one to a dark palette without it (ADR-0182 §1)', () => {
    const { colors } = anAppearance();
    const css = appearanceCss({ ...anAppearance(), colors: { ...colors, light: { ...colors.light, highlight: '#ffc53d', highlightInk: '#111827' } } });
    expect([declared(block(css, ':host'), '--_product-highlight'), declared(block(css, ':host'), '--_product-highlight-ink')]).toEqual(['#ffc53d', '#111827']);
    const dark = block(css, ":host([theme='dark'])");
    expect([declared(dark, '--_product-highlight'), declared(dark, '--_product-highlight-ink')]).toEqual(['initial', 'initial']);
    expect(block(appearanceCss(anAppearance()), ':host')).not.toContain('highlight');
  });

  it('applies the product\'s dark or auto theme only to an element without a theme attribute', () => {
    expect(appearanceCss(anAppearance())).not.toContain(':host(:not([theme]))');

    const dark = appearanceCss(anAppearance({ theme: 'dark' }));
    const own = block(dark, ':host(:not([theme]))');
    expect(declared(own, '--_default-surface')).toBe('#12172b'); // the dark defaults of the theme
    expect(declared(own, 'color-scheme')).toBe('dark');
    expect(declared(own, '--_product-accent')).toBe('#5eead4');

    const auto = appearanceCss(anAppearance({ theme: 'auto' }));
    expect(declared(block(auto, ':host(:not([theme]))'), 'color-scheme')).toBe('light');
    const media = auto.lastIndexOf('@media (prefers-color-scheme: dark)');
    expect(declared(block(auto, ':host(:not([theme]))', media), '--_product-accent')).toBe('#5eead4');
  });
});

describe('the theme reads the product between the host and the defaults', () => {
  it.each([
    ['--_accent', '--tasuke-accent', '--_product-accent', '--_default-accent'],
    ['--_accent-ink', '--tasuke-accent-ink', '--_product-accent-ink', '--_default-accent-ink'],
    ['--_ink', '--tasuke-ink', '--_product-ink', '--_default-ink'],
    ['--_surface', '--tasuke-surface', '--_product-surface', '--_default-surface'],
  ])('%s: the host, then the product, then the default', (name, host, product, fallback) => {
    expect(theme.cssText).toContain(`${name}: var(${host}, var(${product}, var(${fallback})));`);
  });

  it('the radius, the edge and the header follow the same order', () => {
    expect(theme.cssText).toContain('--_radius: var(--tasuke-radius, var(--_product-radius, 10px));');
    expect(theme.cssText).toContain('--_edge: var(--tasuke-edge, var(--_product-edge, color-mix(in srgb, var(--_ink) 51%, var(--_surface))));');
    expect(theme.cssText).toContain('--_header-bg: var(--tasuke-header-bg, var(--_product-header-bg, var(--_accent)));');
    expect(theme.cssText).toContain('--_header-ink: var(--tasuke-header-ink, var(--_product-header-ink, var(--_accent-ink)));');
  });
});
