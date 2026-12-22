import { escapeHtml } from './escape-html.js';
import { closestPassingColor, mix, parseHexColor } from '../../kernel/color-contrast.js';
import type { HexColor } from '../../kernel/color-contrast.js';
import { WidgetTheme } from '../../kernel/widget-appearance.js';
import type { ResolvedWidgetColors } from '../../kernel/widget-appearance.js';
import type { PublicPageAppearance } from '../../kernel/public-page-appearance.js';

/** What only a system in dark mode reads. */
const DARK_SCHEME = '(prefers-color-scheme: dark)';

/** WCAG AA for text. */
const READABLE = 4.5;
const PROBLEM: HexColor = parseHexColor('#b91c1c').unwrap();
const DONE: HexColor = parseHexColor('#15803d').unwrap();

/** The colours of one theme: the ones an admin chose for the widget as they are (ADR-0119 warns them), and the ones this page derives always readable on the surface. */
function paletteOf({ accent, accentInk, ink, surface, edge, headerBackground, headerInk }: ResolvedWidgetColors): string {
  const readable = (color: HexColor): HexColor => closestPassingColor(color, surface, READABLE);
  const tint = mix(accent, surface, 0.1);
  const colors: Readonly<Record<string, HexColor>> = {
    accent, 'accent-ink': accentInk, ink, surface, edge, header: headerBackground, 'header-ink': headerInk,
    tint, mark: closestPassingColor(ink, tint, READABLE), line: mix(ink, surface, 0.15), soft: readable(mix(ink, surface, 0.68)), link: readable(accent), problem: readable(PROBLEM), done: readable(DONE),
  };
  return Object.entries(colors).map(([name, color]) => `--${name}: ${color};`).join(' ');
}

function variablesOf({ colors, radius, theme }: PublicPageAppearance): string {
  const scheme = theme === WidgetTheme.AUTO ? 'light dark' : theme;
  const first = `:root { color-scheme: ${scheme}; --radius: ${String(radius)}px; ${paletteOf(theme === WidgetTheme.DARK ? colors.dark : colors.light)} }`;
  return theme === WidgetTheme.AUTO ? `${first}\n    @media ${DARK_SCHEME} { :root { ${paletteOf(colors.dark)} } }` : first;
}

const RULES = `
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; padding: 2.5rem 1rem; background: var(--tint); color: var(--ink); line-height: 1.5; }
    .card { max-width: 38rem; margin: 0 auto; background: var(--surface); border-radius: calc(var(--radius) * 1.5); overflow: hidden; }
    header { display: flex; align-items: center; gap: .75rem; padding: 1rem 2rem; background: var(--header); color: var(--header-ink); font-weight: 600; overflow-wrap: anywhere; }
    header img { display: block; max-width: 10rem; max-height: 2rem; object-fit: contain; }
    main { padding: 1.75rem 2rem 2rem; }
    h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 .25rem; }
    h2 { font-size: 1.05rem; margin: 2rem 0 1rem; padding-top: 1.5rem; border-top: 1px solid var(--line); }
    form > p { margin: 2rem 0 0; }
    #send-help { margin: 2rem 0 .75rem; }
    #send-help + p { margin-top: 0; }
    .ticket, .help { color: var(--soft); font-size: .9rem; margin: 0 0 .35rem; }
    .field { border: 0; margin: 0 0 1.35rem; padding: 0; min-width: 0; }
    .name { display: block; font-weight: 600; margin-bottom: .25rem; padding: 0; overflow-wrap: anywhere; }
    .mark { display: inline-block; margin-left: .35rem; padding: .05rem .5rem; border-radius: 1rem; background: var(--tint); color: var(--mark); font-weight: 600; font-size: .8rem; }
    input[type=text], input[type=date], select, input[type=file] { width: 100%; font: inherit; border: 1px solid var(--edge); border-radius: var(--radius); background: var(--surface); color: inherit; }
    input[type=text], input[type=date], select { padding: .6rem .7rem; }
    input[type=file] { padding: .65rem; border-style: dashed; }
    input::file-selector-button { font: inherit; padding: .35rem .8rem; margin-right: .75rem; border: 1px solid var(--link); border-radius: var(--radius); background: transparent; color: var(--link); cursor: pointer; }
    input[type=radio], input[type=checkbox] { accent-color: var(--accent); flex: none; width: 1.15rem; height: 1.15rem; margin: 0 .6rem 0 0; }
    .option { display: flex; align-items: center; min-height: 2.75rem; padding: .25rem 0; overflow-wrap: anywhere; }
    .invalid input, .invalid select { border-color: var(--problem); }
    .problem { color: var(--problem); margin: .25rem 0 0; }
    .message { padding: .75rem 1rem; border: 1px solid transparent; border-radius: var(--radius); background: var(--tint); margin: 1.25rem 0 1.5rem; }
    .message:last-child { margin-bottom: 0; }
    .message p { margin: 0; }
    .alert { background: transparent; border-color: var(--problem); color: var(--problem); }
    .alert ul { margin: .35rem 0 0; padding-left: 1.25rem; }
    .alert a { display: inline-block; padding: .2rem 0; color: inherit; }
    .done { display: flex; align-items: flex-start; gap: .6rem; background: transparent; border-color: var(--done); }
    .done svg { flex: none; margin-top: .1rem; color: var(--done); }
    button { background: var(--accent); color: var(--accent-ink); border: 0; border-radius: var(--radius); padding: .75rem 1.5rem; font: inherit; font-weight: 600; cursor: pointer; }
    :focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
    .rating { display: inline-flex; align-items: center; min-height: 2.75rem; padding: .35rem .9rem; border: 1px solid var(--edge); border-radius: var(--radius); cursor: pointer; overflow-wrap: anywhere; }
    .rating:has(:checked) { border-color: var(--link); background: var(--tint); color: var(--mark); font-weight: 600; }
    .ratings { display: flex; flex-wrap: wrap; gap: .5rem; border: 0; margin: 1rem 0 1.35rem; padding: 0; min-width: 0; }
    textarea { width: 100%; min-height: 6rem; padding: .6rem .7rem; font: inherit; border: 1px solid var(--edge); border-radius: var(--radius); background: var(--surface); color: inherit; }
    @media (max-width: 30rem) {
      body { padding: 0; background: var(--surface); }
      .card { border-radius: 0; }
      header { padding: .85rem 1rem; }
      main { padding: 1.25rem 1rem 1.5rem; }
      button { width: 100%; }
    }
  `;

/** The style sheet of a public page, in the look of its product. Every value in it is a colour or a number the kernel parsed, never text somebody wrote. */
const styleOf = (appearance: PublicPageAppearance): string => `\n    ${variablesOf(appearance)}${RULES}`;

export interface PublicPageFrame {
  readonly locale: string;
  readonly title: string;
  /** Empty when the page cannot name a product: then it has no header. */
  readonly productName: string;
  readonly appearance: PublicPageAppearance;
}

/** ADR-0163 §2: the frame every public page shares: the logo and the name of the product over a card, in its brand and with no script. `main` is HTML its page already escaped. */
export function renderPublicPage({ locale, title, productName, appearance }: PublicPageFrame, main: string): string {
  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>${styleOf(appearance)}</style>
</head>
<body>
<div class="card">
${productName === '' ? '' : `<header>${logoOf(appearance)}<span>${escapeHtml(productName)}</span></header>`}
<main>
  ${main}
</main>
</div>
</body>
</html>`;
}

/** The logo of the theme the page is in, a missing one being the other, as in the widget (ADR-0107 §21). The product's name is beside it, so to a screen reader it is decoration. */
function logoOf({ logo, theme }: PublicPageAppearance): string {
  const light = logo.light ?? logo.dark;
  const dark = logo.dark ?? logo.light;
  const shown = theme === WidgetTheme.DARK ? dark : light;
  if (shown === null) return '';
  const image = `<img src="${escapeHtml(shown)}" alt="">`;
  return theme === WidgetTheme.AUTO && dark !== null && dark !== shown ? `<picture><source media="${DARK_SCHEME}" srcset="${escapeHtml(dark)}">${image}</picture>` : image;
}
