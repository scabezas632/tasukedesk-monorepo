// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { BRAND_FONT_FAMILY } from '../brand-font.js';

const src = fileURLToPath(new URL('../../', import.meta.url));
const THEME = 'theme/theme.ts';
const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb)\(/i;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sources(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

type Rgb = readonly [number, number, number];
const luminance = (rgb: Rgb): number => {
  const [r, g, b] = rgb.map((channel) => channel / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
/** `color-mix(in srgb, ink p%, surface)`, as browsers compute it: per gamma-encoded channel. */
const mix = (ink: Rgb, surface: Rgb, share: number): Rgb => ink.map((channel, index) => Math.round(channel * share + (surface[index] ?? 0) * (1 - share))) as unknown as Rgb;

describe('colours', () => {
  it('are written only in the theme, as tokens the host can override', () => {
    const offenders = sources(src)
      .map((path) => relative(src, path).split(sep).join('/'))
      .filter((path) => path !== THEME && COLOR_LITERAL.test(readFileSync(join(src, path), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('give every colour, the edge and the radius a Tasuke default', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    for (const variable of ['--tasuke-accent', '--tasuke-edge', '--tasuke-radius', '--tasuke-ink', '--tasuke-surface', '--tasuke-header-bg', '--tasuke-header-ink']) {
      expect(theme, variable).toMatch(new RegExp(`var\\(${variable},\\s*[^)\\s]`));
    }
  });

  // WCAG 1.4.11: the edge of a field, a select or a status label is a boundary that must read at 3:1 against the surface. The Tasuke default
  // keeps a margin (3.5:1); a host that changes ink or surface sets --tasuke-edge to keep its own (README, Styling).
  it('default the field edge to a mix that reads at 3:1 or more on the Tasuke ink and surface', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    const share = /--_edge: var\(--tasuke-edge, var\(--_product-edge, color-mix\(in srgb, var\(--_ink\) (\d+)%, var\(--_surface\)\)\)\);/.exec(theme)?.[1];
    expect(share).toBeDefined();
    const [ink, surface]: [Rgb, Rgb] = [[17, 24, 39], [255, 255, 255]];
    expect(contrast(mix(ink, surface, Number(share) / 100), surface)).toBeGreaterThanOrEqual(3.4);
  });

  it('define no private token that nothing uses', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    const everything = sources(src).map((path) => readFileSync(path, 'utf8')).join('\n');
    const defined = [...theme.matchAll(/^\s*(--_[\w-]+):/gm)].map((match) => match[1] as string);
    expect(defined.filter((token) => !everything.includes(`var(${token})`))).toEqual([]);
  });

  // ADR-0107 point 1 (it replaces the Borrowed Voice Rule): the default face is the bundled Plus Jakarta Sans, registered as 'Tasuke Sans', behind the host's
  // --tasuke-font. With font="host" the product sheet unsets --_brand-font and the fonts are inherited from the page (test/layout.spec.ts proves both in a browser).
  it('default the faces to the bundled Tasuke Sans, behind the host\'s --tasuke-font and --tasuke-font-heading', () => {
    const theme = readFileSync(join(src, THEME), 'utf8');
    expect(theme).toMatch(/--_font: var\(--tasuke-font, var\(--_brand-font\)\);/);
    expect(theme).toMatch(/--_font-heading: var\(--tasuke-font-heading, var\(--_font\)\);/);
    expect(theme).toMatch(new RegExp(`--_brand-font: '${BRAND_FONT_FAMILY}', `));
  });
});
