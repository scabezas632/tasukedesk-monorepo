import { supportsAdoptingStyleSheets } from 'lit';
import type { PublicWidgetAppearance, ResolvedWidgetColors, WidgetFont } from '@tasuke/sdk';
import { darkDefaults } from './theme.js';

/** Each colour of a palette and the private name the theme reads it from, between the host's `--tasuke-*` and the default (theme.ts). */
const NAMES = {
  accent: '--_product-accent',
  accentInk: '--_product-accent-ink',
  ink: '--_product-ink',
  surface: '--_product-surface',
  edge: '--_product-edge',
  headerBackground: '--_product-header-bg',
  headerInk: '--_product-header-ink',
  highlight: '--_product-highlight',
  highlightInk: '--_product-highlight-ink',
} as const satisfies Record<keyof ResolvedWidgetColors, string>;

/** The widget's default edge, `color-mix(in srgb, ink 51%, surface)`, as the API derives it (rounded per channel). */
function mixedEdge(ink: string, surface: string): string {
  const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const [a, b] = [channels(ink), channels(surface)];
  return `#${a.map((channel, index) => Math.round(channel * 0.51 + (b[index] ?? 0) * 0.49).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The declarations of one palette. The four base colours are always written. The edge and the header are written only when the product chose them: a resolved
 * value that equals what the theme would derive (the edge from ink and surface, the header from the accent and its ink) is left to the theme, so a host that
 * sets only `--tasuke-accent` still gets a header in its accent. So is the highlight of a brand that has none (ADR-0182 §1). In the dark palette a derived role is reset (`initial`), or the light one would carry over.
 */
function palette(colors: ResolvedWidgetColors, reset: boolean): string {
  const derived: Record<'edge' | 'headerBackground' | 'headerInk' | 'highlight' | 'highlightInk', boolean> = {
    edge: colors.edge === mixedEdge(colors.ink, colors.surface),
    headerBackground: colors.headerBackground === colors.accent,
    headerInk: colors.headerInk === colors.accentInk,
    highlight: colors.highlight === undefined,
    highlightInk: colors.highlightInk === undefined,
  };
  return (Object.keys(NAMES) as Array<keyof ResolvedWidgetColors>)
    .map((role) => {
      const isDerived = role in derived && derived[role as keyof typeof derived];
      if (!isDerived) return `${NAMES[role]}: ${colors[role]};`;
      return reset ? `${NAMES[role]}: initial;` : '';
    })
    .filter((line) => line !== '')
    .join(' ');
}

/**
 * ADR-0107 points 19 and 22: the product's resolved appearance as a style sheet on `:host`. It writes private `--_product-*` names, never the public `--tasuke-*`
 * ones: the theme reads `var(--tasuke-x, var(--_product-x, default))`, so whatever the host sets, on the element or on any ancestor, wins without special rules.
 * The dark palette goes under the selectors of ADR-0097 (`theme="dark"`, `theme="auto"` on a dark system). The product's own theme applies only to an element
 * without a `theme` attribute: an explicit attribute wins.
 */
export function appearanceCss(appearance: Pick<PublicWidgetAppearance, 'colors' | 'radius' | 'theme'>): string {
  const light = `${palette(appearance.colors.light, false)} --_product-radius: ${appearance.radius}px;`;
  const dark = palette(appearance.colors.dark, true);
  const rules = [
    `:host { ${light} }`,
    `:host([theme='dark']) { ${dark} }`,
    `@media (prefers-color-scheme: dark) { :host([theme='auto']) { ${dark} } }`,
  ];
  const darkTheme = `${darkDefaults.cssText.trim()} ${dark}`;
  if (appearance.theme === 'dark') rules.push(`:host(:not([theme])) { ${darkTheme} }`);
  if (appearance.theme === 'auto') {
    rules.push(`:host(:not([theme])) { color-scheme: light; }`, `@media (prefers-color-scheme: dark) { :host(:not([theme])) { ${darkTheme} } }`);
  }
  return rules.join('\n');
}

/**
 * The rule that writes in the page's font (ADR-0107 point 1): it unsets the bundled face, so `font-family` inherits from the page unless the host set
 * `--tasuke-font`. Nothing for `brand`, the theme's default.
 */
export function fontCss(font: WidgetFont): string {
  return font === 'host' ? ':host { --_brand-font: initial; }' : '';
}

interface Applied {
  readonly sheet: CSSStyleSheet | HTMLStyleElement;
  css: string;
}

const applied = new WeakMap<ShadowRoot, Applied>();

/**
 * Writes (or clears, with `undefined`) the product sheet of one shadow root, after the element's own styles so it wins over their defaults at the same
 * specificity: an adopted sheet where Lit adopts its styles, else a `<style>` after Lit's (Lit renders before its own styles, so it never removes this one).
 */
export function applyAppearanceCss(root: ShadowRoot, css: string | undefined): void {
  const text = css ?? '';
  let current = applied.get(root);
  if (current === undefined) {
    if (text === '') return;
    if (supportsAdoptingStyleSheets) {
      const sheet = new CSSStyleSheet();
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      current = { sheet, css: '' };
    } else {
      const style = document.createElement('style');
      style.dataset['tasukeAppearance'] = '';
      root.append(style);
      current = { sheet: style, css: '' };
    }
    applied.set(root, current);
  }
  if (current.css === text) return;
  current.css = text;
  if (current.sheet instanceof CSSStyleSheet) current.sheet.replaceSync(text);
  else current.sheet.textContent = text;
}

/** The product sheet a shadow root holds now, or `undefined` (tests). */
export function appearanceCssOf(root: ShadowRoot): string | undefined {
  const css = applied.get(root)?.css;
  return css === undefined || css === '' ? undefined : css;
}
