import { escapeHtml } from './escape-html.js';
import { closestPassingColor, mix, parseHexColor } from '../../kernel/color-contrast.js';
import type { HexColor } from '../../kernel/color-contrast.js';
import { PublicPageHeader } from '../../kernel/public-page-options.js';
import type { CustomerLanguage } from '../../kernel/reply-settings.js';
import { WidgetTheme } from '../../kernel/widget-appearance.js';
import type { ResolvedWidgetColors } from '../../kernel/widget-appearance.js';
import type { PublicPageAppearance } from '../../kernel/public-page-appearance.js';

/** What only a system in dark mode reads. */
const DARK_SCHEME = '(prefers-color-scheme: dark)';

/** WCAG AA for text. */
const READABLE = 4.5;
const PROBLEM: HexColor = parseHexColor('#b91c1c').unwrap();
const DONE: HexColor = parseHexColor('#15803d').unwrap();

/** The colours of one theme, by the name of their variable: the ones an admin chose as they are (ADR-0119 warns them), and the ones this page derives always readable on the surface. */
function colorsOf({ accent, accentInk, ink, surface, edge, headerBackground, headerInk }: ResolvedWidgetColors) {
  const readable = (color: HexColor): HexColor => closestPassingColor(color, surface, READABLE);
  const tint = mix(accent, surface, 0.1);
  return {
    accent, 'accent-ink': accentInk, ink, surface, edge, header: headerBackground, 'header-ink': headerInk,
    tint, mark: closestPassingColor(ink, tint, READABLE), line: mix(ink, surface, 0.15), soft: readable(mix(ink, surface, 0.68)), link: readable(accent), problem: readable(PROBLEM), done: readable(DONE),
  };
}

export type PublicPageColors = ReturnType<typeof colorsOf>;
type OwnColors = (colors: PublicPageColors, chosen: ResolvedWidgetColors) => Readonly<Record<string, HexColor>>;

function variablesOf({ colors, radius, theme }: PublicPageAppearance, own: OwnColors): string {
  const paletteOf = (chosen: ResolvedWidgetColors): string => {
    const shared = colorsOf(chosen);
    return Object.entries({ ...shared, ...own(shared, chosen) }).map(([name, color]) => `--${name}: ${color};`).join(' ');
  };
  const scheme = theme === WidgetTheme.AUTO ? 'light dark' : theme;
  const first = `:root { color-scheme: ${scheme}; --radius: ${String(radius)}px; ${paletteOf(theme === WidgetTheme.DARK ? colors.dark : colors.light)} }`;
  return theme === WidgetTheme.AUTO ? `${first}\n    @media ${DARK_SCHEME} { :root { ${paletteOf(colors.dark)} } }` : first;
}

const RULES = `
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; padding: 2.5rem 1rem; color: var(--ink); line-height: 1.5; }
    .on-tint { background: var(--tint); }
    .on-surface { background: var(--surface); }
    .on-surface .card { border: 1px solid var(--line); }
    .on-brand { background: var(--accent); }
    .card { max-width: 38rem; margin: 0 auto; background: var(--surface); border-radius: calc(var(--radius) * 1.5); overflow: hidden; }
    header { display: flex; align-items: center; gap: .75rem; padding: 1rem 2rem; background: var(--header); color: var(--header-ink); font-weight: 600; overflow-wrap: anywhere; }
    header img { display: block; max-width: 10rem; max-height: 2rem; object-fit: contain; }
    header.plain { padding: 1.75rem 2rem 0; background: none; color: inherit; }
    header.centred { justify-content: center; }
    header.centred img { max-width: 14rem; max-height: 3.5rem; }
    main { padding: 1.75rem 2rem 2rem; }
    footer { padding: 1rem 2rem 1.25rem; border-top: 1px solid var(--line); color: var(--soft); font-size: .9rem; overflow-wrap: anywhere; }
    h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 .25rem; overflow-wrap: anywhere; }
    h2 { font-size: 1.05rem; margin: 2rem 0 1rem; padding-top: 1.5rem; border-top: 1px solid var(--line); }
    form > h2:first-child { margin-top: 1.5rem; padding-top: 0; border-top: 0; }
    .intro { margin: 1rem 0 0; overflow-wrap: anywhere; }
    form > p { margin: 2rem 0 0; }
    #send-help { margin: 2rem 0 .75rem; }
    #send-help + p { margin-top: 0; }
    .ticket, .help { color: var(--soft); font-size: .9rem; margin: 0 0 .35rem; }
    .field { border: 0; margin: 0 0 1.35rem; padding: 0; min-width: 0; }
    .name { display: block; font-weight: 600; margin-bottom: .25rem; padding: 0; overflow-wrap: anywhere; }
    input[type=text], input[type=date], select, input[type=file] { width: 100%; font: inherit; border: 1px solid var(--edge); border-radius: var(--radius); background: var(--surface); color: inherit; }
    input[type=text], input[type=date], select { padding: .6rem .7rem; }
    input[type=file] { padding: .65rem; border-style: dashed; }
    input::file-selector-button { font: inherit; padding: .35rem .8rem; margin-right: .75rem; border: 1px solid var(--link); border-radius: var(--radius); background: transparent; color: var(--link); cursor: pointer; }
    input[type=radio], input[type=checkbox] { accent-color: var(--accent); flex: none; width: 1.15rem; height: 1.15rem; margin: 0 .6rem 0 0; }
    .option { display: flex; align-items: center; min-height: 2.75rem; padding: .25rem 0; overflow-wrap: anywhere; }
    .received { padding: 1rem 0; border-top: 1px solid var(--line); }
    .help + .received { margin-top: 1rem; }
    .received h3 { margin: 0; font-size: 1rem; }
    .received .field { margin: .75rem 0 0; }
    .got { display: flex; align-items: center; gap: .4rem; margin: .15rem 0 0; color: var(--done); font-size: .9rem; }
    .got svg { flex: none; width: 1rem; height: 1rem; }
    summary { width: fit-content; padding: .6rem 0; color: var(--link); font-weight: 600; cursor: pointer; }
    details[open] { padding-bottom: .5rem; }
    details .field { margin-top: .25rem; }
    .picked { list-style: none; margin: .5rem 0 0; padding: 0; }
    .picked li { display: flex; flex-wrap: wrap; align-items: center; gap: 0 .75rem; padding: .35rem 0; border-top: 1px solid var(--line); }
    .picked li:first-child { border-top: 0; }
    .file-name { min-width: 0; overflow-wrap: anywhere; }
    .picked .help { margin: 0; }
    .picked .problem { flex-basis: 100%; margin: 0 0 .5rem; }
    .picked button { width: auto; margin-left: auto; padding: .6rem .25rem; background: transparent; color: var(--link); }
    .sending { margin: 1rem 0; }
    .sending .problem { margin: 0; }
    progress { display: block; width: 100%; height: .75rem; margin-bottom: .35rem; accent-color: var(--accent); }
    button[aria-disabled=true] { opacity: .6; cursor: progress; }
    .finish + form { margin-top: 1rem; }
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
    .finish { padding: 1rem 0; text-align: center; overflow-wrap: anywhere; }
    .finish p { margin: .75rem auto 0; max-width: 28rem; }
    .finish .ticket { margin-top: 0; }
    .tick { display: block; width: 3.5rem; height: 3.5rem; margin: 0 auto 1rem; color: var(--done); }
    a { color: var(--link); }
    button { background: var(--accent); color: var(--accent-ink); border: 0; border-radius: var(--radius); padding: .75rem 1.5rem; font: inherit; font-weight: 600; cursor: pointer; }
    :focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
    .rate { border: 0; margin: 1.25rem 0 1.5rem; padding: 0; min-width: 0; }
    .ratings { display: flex; gap: .5rem; }
    .rating { position: relative; flex: 1 1 0; min-width: 2.75rem; cursor: pointer; }
    .rating input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .choice { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: .35rem; min-height: 4.5rem; height: 100%; padding: .6rem .25rem; border: 2px solid var(--edge); border-radius: var(--radius); text-align: center; overflow-wrap: anywhere; }
    .rating:hover .choice { border-color: var(--link); }
    .rating input:checked + .choice { border-color: var(--link); background: var(--tint); color: var(--mark); font-weight: 700; }
    .rating input:focus-visible + .choice { outline: 3px solid var(--link); outline-offset: 2px; }
    .face { width: 2.1rem; height: 2.1rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; }
    .rating input:checked + .choice .face { stroke-width: 2.6; }
    .open { fill: currentColor; }
    .number { font-size: 1.35rem; line-height: 1.2; }
    .ends { display: flex; justify-content: space-between; margin: .4rem 0 0; color: var(--soft); font-size: .9rem; }
    .unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @supports selector(:has(*)) {
      .reasons { display: none; }
      form:has(.low:checked) .reasons { display: block; }
    }
    @media (forced-colors: active) { .rating input:checked + .choice { border-color: Highlight; } }
    textarea { width: 100%; min-height: 6rem; padding: .6rem .7rem; font: inherit; border: 1px solid var(--edge); border-radius: var(--radius); background: var(--surface); color: inherit; }
    @media (max-width: 30rem) {
      body { padding: 0; }
      .on-tint { background: var(--surface); }
      .on-tint .card, .on-surface .card { border: 0; border-radius: 0; }
      .on-brand { padding: .75rem; }
      header { padding: .85rem 1rem; }
      header.plain { padding: 1.25rem 1rem 0; }
      main { padding: 1.25rem 1rem 1.5rem; }
      footer { padding: 1rem; }
      button { width: 100%; }
    }
  `;

/** Beside what is well: `.done` and `.got` give it its colour. */
export const DONE_ICON = '<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** The style sheet of a public page, in the look of its product. Every value in it is a colour or a number the kernel parsed, never text somebody wrote. */
const styleOf = (appearance: PublicPageAppearance, rules: string, colors: OwnColors): string => `\n    ${variablesOf(appearance, colors)}${RULES}${rules}`;

export interface PublicPageFrame {
  readonly locale: CustomerLanguage;
  readonly title: string;
  /** Empty when the page cannot name a product: then it has neither header nor footer. */
  readonly productName: string;
  readonly appearance: PublicPageAppearance;
  /** `false` leaves out the one of the product, which speaks to whoever got an e-mail. */
  readonly footer?: boolean;
  /** Only of a page that is made to be shared. */
  readonly preview?: LinkPreview;
  /** Rules of this page alone, after the shared ones. */
  readonly styles?: string;
  /** Colours of this page alone, by the name of their variable, made from the shared ones of each theme and from the ones that were chosen. */
  readonly colors?: OwnColors;
  /** `true` leaves out the card, the header and the footer: the page lays out its own boxes. */
  readonly open?: boolean;
}

/** What another site shows of a link to a page (its `og:` tags). It keeps its own copy: nothing that has to stop being seen with the page. */
export interface LinkPreview {
  readonly title: string;
  readonly description: string;
  readonly url: string;
  /** `null` for a page of nobody whose name can be said. */
  readonly siteName: string | null;
  readonly image: string | null;
}

function previewTags({ title, description, url, siteName, image }: LinkPreview): string {
  const tags = Object.entries({ type: 'website', title, description, url, ...(siteName !== null && { site_name: siteName }), ...(image !== null && { image }) });
  return tags.map(([name, content]) => `\n  <meta property="og:${name}" content="${escapeHtml(content)}">`).join('');
}

/** ADR-0163 §5, §6: the frame every public page shares: the header, a card and the footer of the product, in its look. `main` is HTML its page already escaped. */
export function renderPublicPage({ locale, title, productName, appearance, footer = true, preview, styles = '', colors = () => ({}), open = false }: PublicPageFrame, main: string): string {
  const named = productName !== '';
  const card = `<div class="card">
${named ? headerOf(productName, appearance) : ''}
<main>
  ${main}
</main>
${named && footer ? `<footer>${escapeHtml(appearance.texts[locale].footer)}</footer>` : ''}
</div>`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(locale)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>${preview === undefined ? '' : previewTags(preview)}
  <style>${styleOf(appearance, styles, colors)}</style>
</head>
<body class="on-${appearance.background}">
${open ? `<main class="open">\n  ${main}\n</main>` : card}
</body>
</html>`;
}

const TICK = '<svg class="tick" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="24" fill="currentColor"/><path d="M14 25l7 7 13-15" fill="none" stroke="var(--surface)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** ADR-0163 §6: how every public page ends: a green mark, a title that says it, and what the customer can do now (HTML its page already escaped). */
export const renderConfirmation = (title: string, next: string): string => `<div class="finish">${TICK}<h1>${escapeHtml(title)}</h1>${next}</div>`;

/** The name of the product is always there: as text, or as what the logo alone says. A logo that was chosen and is missing leaves the name. */
function headerOf(productName: string, appearance: PublicPageAppearance): string {
  const name = `<span>${escapeHtml(productName)}</span>`;
  if (appearance.header === PublicPageHeader.BAND) return `<header>${logoOf(appearance, '')}${name}</header>`;
  const logo = appearance.header === PublicPageHeader.LOGO ? logoOf(appearance, productName) : '';
  return logo === '' ? `<header class="plain">${name}</header>` : `<header class="plain centred">${logo}</header>`;
}

/** The logo of the theme the page is in, a missing one being the other, as in the widget (ADR-0107 §21). Beside the name of the product it is decoration, so it says nothing. */
export function logoOf({ logo, theme }: PublicPageAppearance, says: string): string {
  const light = logo.light ?? logo.dark;
  const dark = logo.dark ?? logo.light;
  const shown = theme === WidgetTheme.DARK ? dark : light;
  if (shown === null) return '';
  const image = `<img src="${escapeHtml(shown)}" alt="${escapeHtml(says)}">`;
  return theme === WidgetTheme.AUTO && dark !== null && dark !== shown ? `<picture><source media="${DARK_SCHEME}" srcset="${escapeHtml(dark)}">${image}</picture>` : image;
}
