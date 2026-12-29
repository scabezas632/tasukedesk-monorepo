import type { CertificateBrand, CertificateDesign, CustomerCertificate } from '@tasuke/sdk';
import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { formatLongDay } from '../format/dates.js';
import type { AcademyHost } from './academy-courses.js';
import { ownStyles } from './own-styles.js';

/**
 * A certificate as a sheet of paper (ADR-0170 §7), with the header, frame, medal and title its product chose: the big one, which says all of it, and the small one, a picture of it. It is
 * drawn as the public page of the API draws it (`apps/api/.../http/certificate-sheet.ts`): the two change together. Its paper stays white in the dark theme, as what is printed is.
 * Parts: `certificate`, `certificate-brand`, `certificate-logo`, `certificate-academy`, `certificate-name`, `certificate-title`, `certificate-about`, `certificate-code` and
 * `certificate-sheet`, the small one.
 */
export const sheetStyles = css`
  .sheet {
    --_sheet-problem: color-mix(in srgb, red 72%, black);
    --_sheet-rule: color-mix(in srgb, var(--_sheet-ink) 34%, white);
    --_sheet-deep: color-mix(in srgb, var(--_sheet-brand) 74%, black);
    --_sheet-thin: color-mix(in srgb, var(--_sheet-brand) 40%, white);
    --_sheet-thick: var(--_sheet-brand);
    position: relative;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: var(--_pad);
    border-radius: var(--_radius-sm);
    background: white;
    box-shadow:
      0 0 0 1px var(--_line),
      var(--_elevation-raised);
    color: var(--_sheet-ink);
    color-scheme: light;
    line-height: 1.35;
    text-align: center;
    overflow-wrap: anywhere;
  }
  .sheet.annulled {
    --_sheet-header: color-mix(in srgb, black 55%, white);
    --_sheet-header-ink: white;
    --_sheet-brand: color-mix(in srgb, black 64%, white);
    --_sheet-thick: color-mix(in srgb, black 38%, white);
    --_sheet-thin: color-mix(in srgb, black 17%, white);
  }
  /* As little weight as a class: what a span is made of below wins. */
  .sheet :where(span) {
    display: block;
    min-width: 0;
  }
  .sheet [hidden] {
    display: none !important;
  }
  /* The logo in the middle, whatever its shape. */
  .sheet .sheet-logo {
    display: flex;
    justify-content: center;
  }
  .sheet p,
  .sheet dl,
  .sheet dd {
    max-width: 100%;
    margin: 0;
  }
  .sheet-band,
  .sheet-crest {
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    line-height: 1.2;
  }
  .sheet-band {
    min-height: var(--_band);
    padding: var(--_space-3) var(--_space-4);
    background: var(--_sheet-header);
    color: var(--_sheet-header-ink);
  }
  .sheet-band.lined {
    margin: -2px -2px 0;
  }
  .sheet-band.edged {
    margin: calc(-1 * var(--_pad)) calc(-1 * var(--_pad)) 0;
  }
  .sheet-crest {
    position: relative;
    padding: var(--_crest) var(--_space-4) 0;
    color: var(--_sheet-brand);
  }
  .sheet.named .sheet-crest {
    padding-top: calc(var(--_crest) + var(--_space-3));
  }
  .sheet img {
    display: block;
    width: auto;
    height: auto;
    max-width: min(var(--_logo-width), 100%);
    max-height: var(--_logo-height);
    object-fit: contain;
  }
  .sheet.annulled img {
    filter: grayscale(1);
  }
  /* Over the band, under the words. */
  .sheet-frame i {
    position: absolute;
    pointer-events: none;
  }
  .sheet-frame .line.thin {
    inset: var(--_thin);
    border: 1px solid var(--_sheet-thin);
  }
  .sheet-frame .line.thick {
    inset: var(--_thick);
    border: var(--_stroke) solid var(--_sheet-thick);
  }
  .sheet-frame .line.plain {
    inset: var(--_plain);
    border: 1px solid var(--_sheet-brand);
  }
  .sheet .sheet-frame.strip {
    position: absolute;
    inset: 0 0 auto;
    height: var(--_strip);
    background: var(--_sheet-brand);
  }
  /* The notched corners of a diploma. */
  .sheet-frame .corner {
    border: 0 solid;
    background: white;
  }
  .sheet-frame .corner.thin {
    --_line-width: 1px;
    width: var(--_corner-thin);
    height: var(--_corner-thin);
    border-color: var(--_sheet-thin);
  }
  .sheet-frame .corner.thick {
    --_line-width: var(--_stroke);
    width: var(--_corner-thick);
    height: var(--_corner-thick);
    border-color: var(--_sheet-thick);
  }
  .sheet-frame .top {
    top: var(--_thick);
    border-bottom-width: var(--_line-width);
  }
  .sheet-frame .bottom {
    bottom: var(--_thick);
    border-top-width: var(--_line-width);
  }
  .sheet-frame .left {
    left: var(--_thick);
    border-right-width: var(--_line-width);
  }
  .sheet-frame .right {
    right: var(--_thick);
    border-left-width: var(--_line-width);
  }
  .sheet-frame .top.left {
    border-bottom-right-radius: 100%;
  }
  .sheet-frame .top.right {
    border-bottom-left-radius: 100%;
  }
  .sheet-frame .bottom.left {
    border-top-right-radius: 100%;
  }
  .sheet-frame .bottom.right {
    border-top-left-radius: 100%;
  }
  .sheet .sheet-medal {
    flex: none;
  }
  .medal-ribbon {
    fill: var(--_sheet-deep);
  }
  .medal-seal {
    fill: var(--_sheet-brand);
  }
  .medal-ring {
    fill: none;
    stroke: white;
    stroke-width: 2;
  }
  .medal-ring.inner {
    stroke-width: 1;
    opacity: 0.6;
  }
  .medal-star {
    fill: white;
    stroke: white;
    stroke-width: 2;
    stroke-linejoin: round;
  }
  .sheet .sheet-stamp {
    padding: 0.375rem 1.125rem;
    border: 3px solid var(--_sheet-problem);
    border-radius: 8px;
    color: var(--_sheet-problem);
    font-weight: 700;
    letter-spacing: 0.06em;
    transform: rotate(-7deg);
  }
  .sheet .sheet-heading,
  .sheet .sheet-person,
  .sheet .sheet-name {
    font-family: Georgia, 'Times New Roman', serif;
    text-wrap: balance;
  }
  .sheet .sheet-heading {
    color: var(--_sheet-brand);
  }
  .sheet.named .sheet-heading {
    color: var(--_sheet-ink);
  }
  .sheet.named.annulled .sheet-heading {
    color: var(--_sheet-brand);
  }

  /* The big one: the narrow numbers of the public page, and from 34rem of its own width the wide ones. */
  .sheet-holder {
    container: sheet / inline-size;
    width: 100%;
    max-width: 47.5rem;
    margin-inline: auto;
  }
  .sheet.big {
    --_pad: 16px;
    --_band: 5.25rem;
    --_crest: 14px;
    --_logo-width: 20rem;
    --_logo-height: 46px;
    --_thin: 16px;
    --_thick: 11px;
    --_plain: 13px;
    --_corner-thin: 23px;
    --_corner-thick: 18px;
    --_stroke: 1.5px;
    --_strip: 10px;
  }
  .big :is(.sheet-band, .sheet-crest) {
    font-size: 1.5rem;
  }
  .sheet-content {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    padding: 0.875rem 1rem;
  }
  .big .sheet-heading {
    font-size: 1.75rem;
    line-height: 1.15;
  }
  .big.named .sheet-crest ~ .sheet-content {
    padding-top: 1.125rem;
  }
  .sheet-lead,
  .sheet-version {
    color: var(--_sheet-soft);
  }
  .big .sheet-lead {
    margin-top: 0.5rem;
    font-size: 0.9375rem;
  }
  .big .sheet-person {
    margin-top: 0.125rem;
    font-size: 1.875rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .sheet-person::after {
    content: '';
    display: block;
    width: 12.5rem;
    max-width: 100%;
    height: 1px;
    margin: 0.5rem auto 0;
    background: var(--_sheet-thin);
  }
  .big .sheet-achieved {
    margin-top: 0.125rem;
    font-size: 1.25rem;
    font-weight: 700;
  }
  .big.annulled .sheet-achieved {
    margin-top: 0.875rem;
    color: var(--_sheet-soft);
  }
  .big .sheet-version {
    margin-top: 0.25rem;
    font-size: 0.875rem;
  }
  .sheet-foot {
    display: grid;
    align-self: stretch;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-areas: 'medal medal' 'date issuer' 'date issuer' 'qr qr';
    align-items: end;
    gap: 0 var(--_space-4);
    margin-top: auto;
    padding-top: 1.25rem;
  }
  .annulled .sheet-foot {
    grid-template-areas: 'stamp stamp' 'date issuer' 'date issuer';
    padding-top: 1.5rem;
  }
  .big .sheet-medal {
    grid-area: medal;
    justify-self: center;
    width: 82px;
    height: 102px;
    margin-bottom: 1rem;
  }
  .sheet-foot dl {
    display: grid;
    grid-row-gap: 0;
    grid-template-rows: subgrid;
    align-self: stretch;
    min-width: 0;
  }
  .sheet-foot .date {
    grid-area: date;
  }
  .sheet-foot .issuer {
    grid-area: issuer;
  }
  .sheet-foot dt {
    grid-row: 2;
    align-self: start;
    padding-top: 0.25rem;
    color: var(--_sheet-soft);
    font-size: 0.8125rem;
  }
  .sheet-foot dd {
    grid-row: 1;
    align-self: end;
    padding-bottom: 0.25rem;
    border-bottom: 1px solid var(--_sheet-rule);
    font-size: 0.875rem;
    font-weight: 600;
    text-wrap: balance;
  }
  .sheet-foot .signed dd {
    font: 700 1.0625rem/1.25 Georgia, 'Times New Roman', serif;
  }
  .big .sheet-stamp {
    grid-area: stamp;
    justify-self: center;
    margin-bottom: 1.75rem;
    font-size: 1.375rem;
  }
  .sheet-qr {
    grid-area: qr;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-2);
    min-width: 0;
    min-height: var(--_tap);
    margin-top: var(--_space-4);
    padding-top: var(--_space-3);
    border-top: 1px solid var(--_sheet-thin);
    color: var(--_sheet-soft);
    font-size: 0.8125rem;
    text-align: left;
    text-decoration: none;
  }
  .sheet-qr svg {
    flex: none;
  }
  .sheet-qr .paper {
    fill: white;
  }
  .sheet-qr .code {
    fill: black;
  }
  .sheet-qr > span {
    flex: 1 1 8rem;
  }
  /* Whole in a line of its own where it fits. */
  .sheet-qr .host {
    display: inline-block;
    max-width: 100%;
  }
  .sheet-qr .check {
    color: var(--_sheet-ink);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .sheet-qr:hover > span {
    text-decoration: underline;
  }
  .sheet-qr:focus-visible {
    outline-color: var(--_sheet-brand);
  }
  @container sheet (width >= 34rem) {
    .sheet.big {
      --_pad: 21px;
      --_band: 7rem;
      --_crest: 21px;
      --_logo-height: 64px;
      --_thin: 21px;
      --_thick: 14px;
      --_plain: 18px;
      --_corner-thin: 31px;
      --_corner-thick: 24px;
      --_stroke: 2px;
      min-height: 604px;
    }
    .sheet.big.annulled {
      min-height: 0;
    }
    .big .sheet-band {
      font-size: 2rem;
    }
    .big .sheet-crest {
      font-size: 1.875rem;
    }
    .big.named .sheet-crest {
      padding-top: 37px;
    }
    .sheet-content {
      padding: 1.25rem 39px 1.0625rem;
    }
    .big .sheet-crest ~ .sheet-content {
      padding-top: 0.875rem;
    }
    .big.named .sheet-crest ~ .sheet-content {
      padding-top: 1.875rem;
    }
    .big .sheet-heading {
      font-size: 2.25rem;
    }
    .big .sheet-lead {
      font-size: 1rem;
    }
    .big .sheet-person {
      font-size: 2.625rem;
    }
    .sheet-person::after {
      width: 17.5rem;
    }
    .big .sheet-achieved {
      font-size: 1.4375rem;
    }
    .big .sheet-version {
      font-size: 0.9375rem;
    }
    .sheet-foot {
      grid-template-columns: clamp(100px, 22%, 140px) minmax(0, 1fr) minmax(0, 1fr) clamp(100px, 25%, 160px);
      grid-template-areas: 'medal date issuer qr' 'medal date issuer qr';
      column-gap: var(--_space-4);
      padding-top: var(--_space-4);
    }
    .sheet-foot.bare {
      grid-template-columns: minmax(0, 1fr) clamp(100px, 25%, 160px) minmax(0, 1fr);
      grid-template-areas: 'date qr issuer' 'date qr issuer';
      column-gap: 2.5rem;
    }
    .sheet-foot.uncoded {
      grid-template-columns: clamp(100px, 22%, 140px) minmax(0, 1fr) minmax(0, 1fr);
      grid-template-areas: 'medal date issuer' 'medal date issuer';
    }
    .sheet-foot.bare.uncoded {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      grid-template-areas: 'date issuer' 'date issuer';
    }
    .annulled .sheet-foot {
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      grid-template-areas: 'date stamp issuer' 'date stamp issuer';
      column-gap: 1.75rem;
    }
    .big .sheet-medal {
      width: 100px;
      height: 125px;
      margin: 0;
    }
    .sheet-foot dt {
      min-height: 3.25rem;
      font-size: 0.875rem;
    }
    .annulled .sheet-foot dt {
      min-height: 0;
    }
    .sheet-foot dd {
      font-size: 0.9375rem;
    }
    .sheet-foot .signed dd {
      font-size: 1.1875rem;
    }
    .big .sheet-stamp {
      margin-bottom: 0.875rem;
      font-size: 1.5rem;
    }
    .sheet-qr {
      justify-self: center;
      flex-direction: column;
      gap: 0.375rem;
      margin: 0;
      padding: 0;
      border: 0;
      text-align: center;
    }
    .sheet-qr > span {
      flex: none;
      max-width: 100%;
    }
    .sheet-qr .check {
      color: inherit;
      font: inherit;
    }
    .sheet-qr :is(.check, .at) {
      display: inline;
    }
  }

  /* The small one, whose sheets of a row are as tall as each other. */
  .sheet.small {
    --_pad: 13px;
    --_band: 3.375rem;
    --_crest: 10px;
    --_logo-width: 9.375rem;
    --_logo-height: 1.875rem;
    --_thin: 13px;
    --_thick: 8px;
    --_plain: 10px;
    --_corner-thin: 19px;
    --_corner-thick: 14px;
    --_stroke: 1.5px;
    --_strip: 7px;
    min-height: 17.1875rem;
    height: 100%;
  }
  .small :is(.sheet-band, .sheet-crest) {
    font-size: 1.125rem;
  }
  .small .sheet-band {
    padding-block: var(--_space-2);
  }
  .small .sheet-academy,
  .small .sheet-name,
  .small .sheet-title {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
  }
  .small .sheet-content {
    padding: 0.625rem 0.75rem 0.375rem;
  }
  .small .sheet-heading,
  .small .sheet-date {
    color: var(--_sheet-soft);
    font-size: 0.8125rem;
  }
  .small .sheet-name {
    font-size: 1.3125rem;
    font-weight: 700;
    line-height: 1.25;
  }
  .small .sheet-title {
    margin-top: 0.25rem;
    font-weight: 600;
    -webkit-line-clamp: 3;
  }
  .small .sheet-date {
    margin-top: 0.125rem;
  }
  .small .sheet-medal {
    width: 2.875rem;
    height: 3.5rem;
    margin-top: auto;
    padding-top: var(--_space-1);
  }
  .small .sheet-stamp {
    margin-block: auto var(--_space-3);
    font-size: 0.9375rem;
  }
`;

/** What both sheets take from the product. */
export interface SheetLook {
  readonly design: CertificateDesign;
  readonly brand: CertificateBrand;
}

/** The colours of the brand, which the sheet mixes the others out of. Written through the CSSOM: the page may forbid inline styles. An annulled one is grey. */
const inksOf = ({ header, headerInk, accent, ink, soft }: CertificateBrand, annulled: boolean): Readonly<Record<string, string>> => ({
  '--_sheet-ink': ink,
  '--_sheet-soft': soft,
  ...(annulled ? {} : { '--_sheet-header': header, '--_sheet-header-ink': headerInk, '--_sheet-brand': accent }),
});

const classesOf = (size: 'big' | 'small', { header }: CertificateDesign, annulled: boolean): string => ['sheet', size, ...(annulled ? ['annulled'] : []), ...(header === 'name' ? ['named'] : [])].join(' ');

/** The logo, which says the name of the academy, or else the name: also when the logo does not load. «Solo el nombre» never shows it. */
function renderMark({ design: { header }, brand: { logo } }: SheetLook, academyName: string, alt: string): TemplateResult {
  const name = (hidden: boolean): TemplateResult => html`<span class="sheet-academy" part="certificate-academy" ?hidden=${hidden}>${academyName}</span>`;
  if (header === 'name' || logo === null) return name(false);
  const show = (event: Event, loaded: boolean): void => {
    const picture = (event.target as HTMLImageElement).parentElement as HTMLElement;
    picture.hidden = !loaded;
    (picture.nextElementSibling as HTMLElement).hidden = loaded;
  };
  return html`${keyed(
    logo,
    html`<span class="sheet-logo" part="certificate-logo"><img src=${logo} alt=${alt} @load=${(event: Event) => show(event, true)} @error=${(event: Event) => show(event, false)} /></span>${name(true)}`,
  )}`;
}

/** The band in the header colour, or the paper itself. */
function renderHeader(look: SheetLook, academyName: string, alt: string): TemplateResult {
  const { header, frame } = look.design;
  const edge = frame === 'plain' ? ' lined' : frame === 'none' ? ' edged' : '';
  return html`<span class=${header === 'band' ? `sheet-band${edge}` : 'sheet-crest'} part="certificate-brand">${renderMark(look, academyName, alt)}</span>`;
}

/** The classic one, a double line with concave corners; a single plain line; or only a strip at the top edge, which the band already is when there is one. */
function renderFrame({ header, frame }: CertificateDesign): TemplateResult | typeof nothing {
  if (frame === 'none') return header === 'band' ? nothing : html`<span class="sheet-frame strip" aria-hidden="true"></span>`;
  const corners = (weight: string): TemplateResult[] => ['top left', 'top right', 'bottom left', 'bottom right'].map((corner) => html`<i class="corner ${weight} ${corner}"></i>`);
  const lines = frame === 'plain' ? html`<i class="line plain"></i>` : ['thin', 'thick'].map((weight) => html`<i class="line ${weight}"></i>${corners(weight)}`);
  return html`<span class="sheet-frame" aria-hidden="true">${lines}</span>`;
}

const SCALLOPS =
  'M105 54A8.1 8.1 0 0 1 102.3 69.4A8.1 8.1 0 0 1 94.5 82.9A8.1 8.1 0 0 1 82.5 93A8.1 8.1 0 0 1 67.8 98.3A8.1 8.1 0 0 1 52.2 98.3A8.1 8.1 0 0 1 37.5 93A8.1 8.1 0 0 1 25.5 82.9A8.1 8.1 0 0 1 17.7 69.4A8.1 8.1 0 0 1 15 54A8.1 8.1 0 0 1 17.7 38.6A8.1 8.1 0 0 1 25.5 25.1A8.1 8.1 0 0 1 37.5 15A8.1 8.1 0 0 1 52.2 9.7A8.1 8.1 0 0 1 67.8 9.7A8.1 8.1 0 0 1 82.5 15A8.1 8.1 0 0 1 94.5 25.1A8.1 8.1 0 0 1 102.3 38.6A8.1 8.1 0 0 1 105 54z';

/** The rosette with its ribbons and a star, drawn without a picture to download. Its classes are its own: the theme has a `.seal`, which would move that of the medal. */
const medal = html`<svg class="sheet-medal" viewBox="0 0 120 150" aria-hidden="true" focusable="false">
  ${svg`<path class="medal-ribbon" d="M40 80L20 138L38 133L48 148L66 92zM80 80L100 138L82 133L72 148L54 92z" />
    <path class="medal-seal" d=${SCALLOPS} />
    <circle class="medal-ring" cx="60" cy="54" r="36" />
    <circle class="medal-ring inner" cx="60" cy="54" r="31" />
    <path class="medal-star" d="M60 35L64.9 47.2L78.1 48.1L68 56.6L71.2 69.4L60 62.4L48.8 69.4L52 56.6L41.9 48.1L55.1 47.2z" />`}
</svg>`;

/** The four modules of white a reader needs around a code, and two pixels a module: a phone does not read a finer one off a screen. */
const QUIET = 4;
const MODULE = 2;

/** The code of the public page, which with its words is one link to it. A reader that hears the certificate has the words. */
function renderCode(host: AcademyHost, url: string, { size, path }: { readonly size: number; readonly path: string }): TemplateResult {
  const [from, side] = [-QUIET, size + 2 * QUIET];
  // Whole in a line of its own; one that is too long for it is cut at its dots, not inside a word of it.
  const address = new URL(url).host.split('.').map((label, index) => html`${index === 0 ? nothing : html`.<wbr />`}${label}`);
  return html`<a class="sheet-qr" part="certificate-code" href=${url} target="_blank" rel="noopener noreferrer"
    ><svg width=${side * MODULE} height=${side * MODULE} viewBox="${from} ${from} ${side} ${side}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">
      ${svg`<rect class="paper" x=${from} y=${from} width=${side} height=${side} /><path class="code" d=${path} />`}</svg
    ><span><span class="check">${host.t('academy.checkAuthentic')}</span> <span class="at">${host.t('academy.checkAt')} <span class="host">${address}</span></span></span></a
  >`;
}

const fieldOf = (kind: string, label: TemplateResult | string, value: string): TemplateResult => html`<dl class=${kind}>
  <dt>${label}</dt>
  <dd>${value}</dd>
</dl>`;

/** The medal, the day, who issued or signed it and the code; once annulled, the stamp takes the place of the medal and of the code, and the academy says it issued it. */
function renderFoot(host: AcademyHost, { design, academyName, earnedOn, annulledAt, signature, publicLink, qr }: CustomerCertificate): TemplateResult {
  const valid = annulledAt === null;
  const url = publicLink?.shared === true ? publicLink.url : null;
  const signed = valid && signature !== null;
  const code = valid && url !== null && qr !== null ? renderCode(host, url, qr) : nothing;
  const shape = ['sheet-foot', ...(valid && !design.medal ? ['bare'] : []), ...(valid && code === nothing ? ['uncoded'] : [])].join(' ');
  return html`<div class=${shape}>
    ${valid && design.medal ? medal : nothing} ${fieldOf('date', host.t('academy.date'), formatLongDay(earnedOn, host.language, 'UTC'))}
    ${valid ? nothing : html`<p class="sheet-stamp">${host.t('academy.stamp')}</p>`}
    ${signed
      ? fieldOf('issuer signed', html`${[signature.role, academyName].filter((line) => line !== '').map((line) => html`<span>${line}</span>`)}`, signature.name)
      : fieldOf('issuer', host.t('academy.issuer'), academyName)}
    ${code}
  </div>`;
}

/** The certificate itself, which says all of it in the order it is heard. Once annulled it has no name, and then does not say that anybody passed or completed it. */
export function renderBigSheet(host: AcademyHost, certificate: CustomerCertificate): TemplateResult {
  const { design, brand, academyName, name, title, examNumber, annulledAt } = certificate;
  const annulled = annulledAt !== null;
  return html`<div class="sheet-holder">
    <section class=${classesOf('big', design, annulled)} part="certificate" aria-label=${host.t('academy.yourCertificate')} ${ownStyles(inksOf(brand, annulled))}>
      ${renderHeader(certificate, academyName, academyName)} ${renderFrame(design)}
      <div class="sheet-content">
        <p class="sheet-heading">${design.title[host.language]}</p>
        ${annulled
          ? nothing
          : html`<p class="sheet-lead">${host.t('academy.certifies')}</p>
              <p class="sheet-person" part="certificate-name">${name}</p>
              <p class="sheet-lead">${host.t(examNumber === null ? 'academy.hasCompleted' : 'academy.hasPassed')}</p>`}
        <p class="sheet-achieved" part="certificate-title">${title}</p>
        ${examNumber === null ? nothing : html`<p class="sheet-version" part="certificate-about">${host.t('academy.examVersion', { number: String(examNumber) })}</p>`}
        ${renderFoot(host, certificate)}
      </div>
    </section>
  </div>`;
}

export interface SmallSheet extends SheetLook {
  readonly academyName: string;
  /** Whose it is; nothing while it is not known. */
  readonly name: string | undefined;
  readonly title: string;
  readonly date: string;
  readonly annulled?: boolean;
}

/** The small one is a picture: whoever draws it says in words what it shows. */
export function renderSmallSheet(host: AcademyHost, sheet: SmallSheet): TemplateResult {
  const { design, brand, academyName, name, title, date, annulled = false } = sheet;
  return html`<span class=${classesOf('small', design, annulled)} part="certificate-sheet" aria-hidden="true" ${ownStyles(inksOf(brand, annulled))}>
    ${renderHeader(sheet, academyName, '')} ${renderFrame(design)}
    <span class="sheet-content">
      <span class="sheet-heading">${design.title[host.language]}</span>
      ${name === undefined || annulled ? nothing : html`<span class="sheet-name">${name}</span>`}
      <span class="sheet-title">${title}</span>
      <span class="sheet-date">${date}</span>
      ${annulled ? html`<span class="sheet-stamp">${host.t('academy.stamp')}</span>` : design.medal ? medal : nothing}
    </span>
  </span>`;
}
