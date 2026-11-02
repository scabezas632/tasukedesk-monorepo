import { readFileSync } from 'node:fs';
import { scaleOf } from '../tokens';

/**
 * The two themes of tokens.css, read the way the browser resolves them (ADR-0097 §7, §17): `:root` is the light theme and `:root[data-theme='dark']` redefines the colour tokens. A dark lookup
 * never falls back to a light literal, so a colour without a dark value reads as '' and fails the contrast specs instead of passing with the light value. A pure `var(--other)` alias of `:root`
 * is the one thing that stays in force in dark, because it follows its target there too.
 */
export const stylesheet = readFileSync(new URL('../../../assets/css/tokens.css', import.meta.url), 'utf8');

export const THEMES = ['light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

/** Every surface a word or a graphic can lie on, from the canvas to what pops above the page (in light, the last two are the white surface). */
export const LAYERS = ['--color-ground', '--color-surface-sunken', '--color-surface', '--color-selected', '--color-surface-pane', '--color-surface-pop'] as const;

const DARK_SELECTOR = ":root[data-theme='dark']";

const uncommented = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

function blockOf(css: string, selector: string): string {
  const start = uncommented(css).split(`${selector} {`)[1];
  return start?.slice(0, start.indexOf('}')) ?? '';
}

const declarationsOf = (block: string): Map<string, string> => new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((match) => [match[1]!, match[2]!.trim()]));
const aliasOf = (value: string): string | undefined => /^var\((--[\w-]+)\)$/.exec(value)?.[1];

export const rootTokens = (css = stylesheet): Map<string, string> => declarationsOf(blockOf(css, ':root'));
export const darkTokens = (css = stylesheet): Map<string, string> => declarationsOf(blockOf(css, DARK_SELECTOR));
export const darkBlockCount = (css = stylesheet): number => uncommented(css).split(`${DARK_SELECTOR} {`).length - 1;
export const darkBlockText = (css = stylesheet): string => blockOf(css, DARK_SELECTOR);

/** A token that paints: by its family, or because its value holds a colour, wherever the name places it. */
export const isColorToken = (name: string, value: string): boolean => {
  const scale = scaleOf(name);
  return scale === 'color' || scale === 'triage' || /^--(shadow|chevron)-/.test(name) || /#[0-9a-fA-F]{3,8}\b|\b(rgb|hsl|oklch)\(|stroke='%23/.test(value);
};

/** The colour tokens of `:root` with no value in the dark block. A pure alias is covered only when what it points to is. */
export function colorTokensWithoutDarkValue(css = stylesheet): string[] {
  const root = rootTokens(css);
  const dark = darkTokens(css);
  const covered = (name: string, hops = 0): boolean => {
    if (dark.has(name)) return true;
    const alias = aliasOf(root.get(name) ?? '');
    return alias !== undefined && hops < 4 && covered(alias, hops + 1);
  };
  return [...root].filter(([name, value]) => isColorToken(name, value) && !covered(name)).map(([name]) => name);
}

export interface Palette {
  /** The value of a token in this theme, aliases followed. '' when it has none. */
  readonly raw: (name: string) => string;
  /** The same value when it is a six-digit hex, '' otherwise. */
  readonly hex: (name: string) => string;
}

export function paletteOf(theme: Theme, css = stylesheet): Palette {
  const root = rootTokens(css);
  const dark = darkTokens(css);
  const own = (name: string): string => {
    if (theme === 'light') return root.get(name) ?? '';
    const value = root.get(name) ?? '';
    return dark.get(name) ?? (aliasOf(value) === undefined && isColorToken(name, value) ? '' : value);
  };
  const raw = (name: string): string => {
    let resolved = own(name);
    for (let hop = 0; hop < 4; hop += 1) {
      const alias = aliasOf(resolved);
      if (alias === undefined) break;
      resolved = own(alias);
    }
    return resolved;
  };
  return { raw, hex: (name) => (/^#[0-9a-fA-F]{6}$/.test(raw(name)) ? raw(name) : '') };
}

/** Only a six-digit hex is readable: anything else throws, because it would parse as black and pass a contrast check it never took. */
export const rgb = (color: string): [number, number, number] => {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) throw new Error(`not a six-digit hex colour: ${JSON.stringify(color)}`);
  const n = Number.parseInt(color.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
};
const channel = (value: number): number => {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
export const luminance = (color: string): number => {
  const [r, g, b] = rgb(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
};
export const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};
/** A translucent colour laid over an opaque one, as `color-mix(in srgb, top alpha%, transparent)` paints it over the ground. */
export const over = (top: string, alpha: number, ground: string): string => {
  const [a, b] = [rgb(top), rgb(ground)];
  return `#${a.map((value, index) => Math.round(value * alpha + b[index]! * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
};
/** The stroke colour written inside an inline SVG token (`stroke='%23rrggbb'`), as a hex. */
export const strokeOf = (value: string): string => {
  const found = /stroke='%23([0-9a-fA-F]{6})'/.exec(value)?.[1];
  return found === undefined ? '' : `#${found}`;
};
