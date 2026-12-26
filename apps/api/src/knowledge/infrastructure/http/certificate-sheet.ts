import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { closestPassingColor, mix, parseHexColor } from '../../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../../shared/kernel/color-contrast.js';
import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import type { ResolvedWidgetColors } from '../../../shared/kernel/widget-appearance.js';
import type { PublicCertificate } from '../../application/get-certificate-page.js';
import type { CertificateDesign, CertificateSignature } from '../../domain/certificate-design.js';
import { qrCodeOf } from '../qr-code.js';
import type { CertificatePageCopy } from './certificate-page.copy.js';

/** ADR-0170 §7: the certificate as a sheet of paper, with the header, frame, medal, title and signature its product chose. */

const WHITE = parseHexColor('#ffffff').unwrap();
const BLACK = parseHexColor('#000000').unwrap();
const PROBLEM = parseHexColor('#b91c1c').unwrap();
/** WCAG AA for text. */
const READABLE = 4.5;
/** The four modules of white a reader needs around a code. */
const QUIET = 4;
/** Whole pixels, and two: a phone does not read a finer code off an ordinary screen. */
const MODULE = 2;

export const logoOf = ({ logo }: PublicPageAppearance): string | null => logo.light ?? logo.dark;

export interface CertificateSheetContext {
  readonly copy: CertificatePageCopy;
  /** The day it was earned, as the page writes it. */
  readonly day: string;
  /** What the sheet is headed with, in the language of the page. */
  readonly heading: string;
  readonly logo: string | null;
}

/** Once annulled it has no name, and then it does not say that somebody passed or completed it, nor carries a medal or a code. */
export function renderCertificateSheet(certificate: PublicCertificate, context: CertificateSheetContext): string {
  const { copy, heading } = context;
  const { name, title, academyName, examNumber, annulledAt, design } = certificate;
  const whose =
    name === null ? '' : `<p class="lead">${escapeHtml(copy.certifies)}</p><p class="person">${escapeHtml(name)}</p><p class="lead">${escapeHtml(examNumber === null ? copy.completed : copy.passed)}</p>`;
  const version = examNumber === null ? '' : `<p class="version">${escapeHtml(copy.examVersion(examNumber))}</p>`;
  const classes = ['sheet', ...(annulledAt === null ? [] : ['annulled']), ...(design.header === 'name' ? ['named'] : [])].join(' ');
  return `<div class="${classes}">
    ${headerOf(design, academyName, context.logo)}
    ${frameOf(design)}
    <div class="content">
      <h2 class="heading">${escapeHtml(heading)}</h2>
      ${whose}
      <p class="achieved">${escapeHtml(title)}</p>${version}
      ${footOf(certificate, context)}
    </div>
  </div>`;
}

/** How the band meets what frames the sheet: the classic line, the plain one, or the edges of the paper. */
const BANDS: Readonly<Record<CertificateDesign['frame'], string>> = { classic: 'band', plain: 'band lined', none: 'band edged' };

/** The band in the header colour, or the paper itself: with the logo, which says the name of the academy, or else the name. «Solo el nombre» never shows the logo. */
function headerOf({ header, frame }: CertificateDesign, academyName: string, logo: string | null): string {
  const image = header === 'name' || logo === null ? null : `<img src="${escapeHtml(logo)}" alt="${escapeHtml(academyName)}">`;
  if (header === 'band') return `<div class="${BANDS[frame]}">${image ?? `<span>${escapeHtml(academyName)}</span>`}</div>`;
  return `<div class="crest">${image ?? `<span class="academy">${escapeHtml(academyName)}</span>`}</div>`;
}

/** The classic one, a double line with concave corners; a single plain line; or only a strip at the top edge, which the band already is when there is one. */
function frameOf({ header, frame }: CertificateDesign): string {
  if (frame === 'none') return header === 'band' ? '' : '<div class="frame strip" aria-hidden="true"></div>';
  const lines =
    frame === 'plain'
      ? ['<i class="line plain"></i>']
      : ['thin', 'thick'].map((weight) => `<i class="line ${weight}"></i>${['top left', 'top right', 'bottom left', 'bottom right'].map((corner) => `<i class="corner ${weight} ${corner}"></i>`).join('')}`);
  return `<div class="frame" aria-hidden="true">${lines.join('')}</div>`;
}

const SCALLOPS =
  'M105 54A8.1 8.1 0 0 1 102.3 69.4A8.1 8.1 0 0 1 94.5 82.9A8.1 8.1 0 0 1 82.5 93A8.1 8.1 0 0 1 67.8 98.3A8.1 8.1 0 0 1 52.2 98.3A8.1 8.1 0 0 1 37.5 93A8.1 8.1 0 0 1 25.5 82.9A8.1 8.1 0 0 1 17.7 69.4A8.1 8.1 0 0 1 15 54A8.1 8.1 0 0 1 17.7 38.6A8.1 8.1 0 0 1 25.5 25.1A8.1 8.1 0 0 1 37.5 15A8.1 8.1 0 0 1 52.2 9.7A8.1 8.1 0 0 1 67.8 9.7A8.1 8.1 0 0 1 82.5 15A8.1 8.1 0 0 1 94.5 25.1A8.1 8.1 0 0 1 102.3 38.6A8.1 8.1 0 0 1 105 54z';

function medalOf(): string {
  return `<svg class="medal" viewBox="0 0 120 150" aria-hidden="true"><path class="ribbon" d="M40 80L20 138L38 133L48 148L66 92zM80 80L100 138L82 133L72 148L54 92z"/><path class="seal" d="${SCALLOPS}"/><circle class="ring" cx="60" cy="54" r="36"/><circle class="ring inner" cx="60" cy="54" r="31"/><path class="star" d="M60 35L64.9 47.2L78.1 48.1L68 56.6L71.2 69.4L60 62.4L48.8 69.4L52 56.6L41.9 48.1L55.1 47.2z"/></svg>`;
}

/** Whole in a line of its own; one that is too long for it is cut at its dots, not inside a word of it. */
const addressOf = (host: string): string => `<span class="host">${escapeHtml(host).replace(/\.(?=.)/g, '.<wbr>')}</span>`;

/** The code of the address of the page, which with its words is one link to it. A reader that hears the page has the words. */
function codeOf(url: string, copy: CertificatePageCopy): string {
  const { size, path } = qrCodeOf(url);
  const [from, side, drawn] = [String(-QUIET), String(size + 2 * QUIET), String((size + 2 * QUIET) * MODULE)];
  const code = `<svg width="${drawn}" height="${drawn}" viewBox="${from} ${from} ${side} ${side}" shape-rendering="crispEdges" aria-hidden="true"><rect x="${from}" y="${from}" width="${side}" height="${side}" fill="#ffffff"/><path d="${path}" fill="#111827"/></svg>`;
  return `<a class="qr" href="${escapeHtml(url)}">${code}<span><span class="check">${escapeHtml(copy.check)}</span> <span class="at">${escapeHtml(copy.at)} ${addressOf(new URL(url).host)}</span></span></a>`;
}

const fieldOf = (kind: 'date' | 'issuer', label: string, value: string): string => `<dl class="${kind}"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></dl>`;

/** Who signs takes the place of the issuer: the name over the line, the role and the academy under it. */
function signedOf({ name, role }: CertificateSignature, academyName: string): string {
  const under = [role, academyName].filter((line) => line !== '').map((line) => `<span>${escapeHtml(line)}</span>`).join('');
  return `<dl class="issuer signed"><dt>${under}</dt><dd>${escapeHtml(name)}</dd></dl>`;
}

/** The medal, the day, who issued or signed it and the code; once annulled, the stamp takes the place of the medal and of the code. */
function footOf({ name, academyName, annulledAt, url, design, signature }: PublicCertificate, { copy, day }: CertificateSheetContext): string {
  const valid = annulledAt === null;
  const medal = valid && name !== null && design.medal ? medalOf() : '';
  const issuer = !valid || signature === null ? fieldOf('issuer', copy.issuer, academyName) : signedOf(signature, academyName);
  return `<div class="${valid && !design.medal ? 'foot bare' : 'foot'}">
        ${medal}${fieldOf('date', copy.date, day)}${valid ? '' : `<p class="stamp">${escapeHtml(copy.stamp)}</p>`}${issuer}${valid ? codeOf(url, copy) : ''}
      </div>`;
}

/** The paper is white also on a dark page, so it takes the light colours of the brand, every ink of it readable on white. */
function inksOf({ headerBackground, headerInk, ink }: ResolvedWidgetColors): string {
  const readable = (color: HexColor): HexColor => closestPassingColor(color, WHITE, READABLE);
  const [text, brand] = [readable(ink), readable(headerBackground)];
  const colors: Readonly<Record<string, HexColor>> = {
    header: headerBackground, 'header-ink': headerInk, ink: text, soft: readable(mix(text, WHITE, 0.7)), rule: mix(text, WHITE, 0.34),
    brand, deep: mix(brand, BLACK, 0.74), thick: brand, thin: mix(brand, WHITE, 0.4), problem: readable(PROBLEM),
  };
  return Object.entries(colors).map(([name, color]) => `--sheet-${name}: ${color};`).join(' ');
}

/** The styles of the sheet. The narrow layout is only that of a screen: paper takes the wide one. */
export const sheetStyles = (colors: ResolvedWidgetColors): string => `
    .sheet { ${inksOf(colors)} }
    .sheet.annulled { --sheet-header: #6b7280; --sheet-header-ink: #ffffff; --sheet-brand: #565c67; --sheet-thick: #9aa0aa; --sheet-thin: #d3d6db; }
    .sheet { color-scheme: light; position: relative; display: flex; flex-direction: column; min-height: 604px; padding: 21px; background: #ffffff; color: var(--sheet-ink); border-radius: 6px; overflow: hidden; text-align: center; overflow-wrap: anywhere; box-shadow: 0 0 0 1px rgb(17 24 39 / .06), 0 14px 34px -12px rgb(17 24 39 / .28); }
    .sheet.annulled { min-height: 0; }
    .band { display: flex; align-items: center; justify-content: center; min-height: 112px; padding: 16px 24px; background: var(--sheet-header); color: var(--sheet-header-ink); font-size: 2rem; font-weight: 700; line-height: 1.2; }
    .band.lined { margin: -2px -2px 0; }
    .band.edged { margin: -21px -21px 0; }
    .band > * { min-width: 0; }
    .band img, .crest img { display: block; max-height: 64px; max-width: min(320px, 100%); object-fit: contain; }
    .annulled .band img, .annulled .crest img { filter: grayscale(1); }
    .crest { position: relative; display: flex; align-items: center; justify-content: center; padding: 21px 39px 0; }
    .crest > * { min-width: 0; }
    .academy { color: var(--sheet-brand); font-size: 30px; font-weight: 700; line-height: 1.2; }
    .named .crest { padding-top: 37px; }
    .sheet.named h2 { color: var(--sheet-ink); }
    .sheet.named.annulled h2 { color: var(--sheet-brand); }
    .crest ~ .content { padding-top: 14px; }
    .named .crest ~ .content { padding-top: 30px; }
    .frame i { position: absolute; pointer-events: none; }
    .frame .line.thin { inset: 21px; border: 1px solid var(--sheet-thin); }
    .frame .line.thick { inset: 14px; border: 2px solid var(--sheet-thick); }
    .frame .line.plain { inset: 18px; border: 1px solid var(--sheet-brand); }
    .frame.strip { position: absolute; top: 0; right: 0; left: 0; height: 10px; background: var(--sheet-brand); }
    .frame .corner { border: 0 solid; background: #ffffff; }
    .frame .corner.thin { --line: 1px; width: 31px; height: 31px; border-color: var(--sheet-thin); }
    .frame .corner.thick { --line: 2px; width: 24px; height: 24px; border-color: var(--sheet-thick); }
    .frame .top { top: 14px; border-bottom-width: var(--line); }
    .frame .bottom { bottom: 14px; border-top-width: var(--line); }
    .frame .left { left: 14px; border-right-width: var(--line); }
    .frame .right { right: 14px; border-left-width: var(--line); }
    .frame .top.left { border-bottom-right-radius: 100%; }
    .frame .top.right { border-bottom-left-radius: 100%; }
    .frame .bottom.left { border-top-right-radius: 100%; }
    .frame .bottom.right { border-top-left-radius: 100%; }
    .content { position: relative; flex: 1; display: flex; flex-direction: column; align-items: center; padding: 20px 39px 17px; }
    .content p { margin: 0; max-width: 100%; }
    .sheet h2 { margin: 0; padding: 0; border: 0; color: var(--sheet-brand); font: 400 36px/1.15 Georgia, 'Times New Roman', serif; }
    .content .lead { margin-top: 8px; color: var(--sheet-soft); }
    .content .person { margin-top: 2px; font: 700 42px/1.2 Georgia, 'Times New Roman', serif; }
    .person::after { content: ''; display: block; width: 280px; max-width: 100%; height: 1px; margin: 8px auto 0; background: var(--sheet-thin); }
    .content .achieved { margin-top: 2px; font-size: 23px; font-weight: 700; line-height: 1.3; }
    .annulled .content .achieved { margin-top: 14px; color: var(--sheet-soft); }
    .content .version { margin-top: 4px; color: var(--sheet-soft); font-size: 15px; }
    .foot { align-self: stretch; display: grid; grid-template-columns: clamp(100px, 22%, 140px) minmax(0, 1fr) minmax(0, 1fr) clamp(100px, 25%, 160px); grid-template-rows: auto auto; grid-template-areas: 'medal date issuer qr' 'medal date issuer qr'; align-items: end; column-gap: 16px; margin-top: auto; padding-top: 16px; }
    .foot.bare { grid-template-columns: minmax(0, 1fr) clamp(100px, 25%, 160px) minmax(0, 1fr); grid-template-areas: 'date qr issuer' 'date qr issuer'; column-gap: 40px; }
    .annulled .foot { grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); grid-template-areas: 'date stamp issuer' 'date stamp issuer'; column-gap: 28px; padding-top: 24px; }
    .medal { grid-area: medal; justify-self: center; width: 100px; height: 125px; }
    .medal .ribbon { fill: var(--sheet-deep); }
    .medal .seal { fill: var(--sheet-brand); }
    .medal .ring { fill: none; stroke: #ffffff; stroke-width: 2; }
    .medal .inner { stroke-width: 1; opacity: .6; }
    .medal .star { fill: #ffffff; stroke: #ffffff; stroke-width: 2; stroke-linejoin: round; }
    .foot dl { display: grid; grid-row-gap: 0; grid-template-rows: subgrid; align-self: stretch; min-width: 0; margin: 0; }
    .foot .date { grid-area: date; }
    .foot .issuer { grid-area: issuer; }
    .foot dt { grid-row: 2; align-self: start; min-height: 52px; padding-top: 4px; color: var(--sheet-soft); font-size: 14px; line-height: 1.35; }
    .annulled .foot dt { min-height: 0; }
    .foot dd { grid-row: 1; align-self: end; margin: 0; padding-bottom: 4px; border-bottom: 1px solid var(--sheet-rule); font-size: 15px; font-weight: 600; line-height: 1.3; text-wrap: balance; }
    .foot .signed dt span { display: block; }
    .foot .signed dd { font: 700 19px/1.25 Georgia, 'Times New Roman', serif; }
    .content .stamp { grid-area: stamp; margin-bottom: 14px; padding: 6px 18px; border: 3px solid var(--sheet-problem); border-radius: 8px; color: var(--sheet-problem); font-size: 24px; font-weight: 700; letter-spacing: .06em; transform: rotate(-7deg); }
    .qr { grid-area: qr; justify-self: center; display: flex; flex-direction: column; align-items: center; min-width: 0; max-width: 100%; color: var(--sheet-soft); font-size: 13px; line-height: 1.3; text-decoration: none; }
    .qr svg { flex: none; }
    .qr > span { min-width: 0; }
    .qr .host { display: inline-block; max-width: 100%; }
    .qr:hover > span { text-decoration: underline; }
    .qr:focus-visible { outline-color: var(--sheet-brand); }
    @media screen and (max-width: 34rem) {
      .sheet { min-height: 0; padding: 16px; }
      .band { min-height: 84px; padding: 12px 16px; font-size: 1.5rem; }
      .band.edged { margin: -16px -16px 0; }
      .band img, .crest img { max-height: 46px; }
      .crest { padding: 14px 16px 0; }
      .named .crest { padding-top: 24px; }
      .academy { font-size: 24px; }
      .named .crest ~ .content { padding-top: 18px; }
      .frame .line.thin { inset: 16px; }
      .frame .line.thick { inset: 11px; border-width: 1.5px; }
      .frame .line.plain { inset: 13px; }
      .frame .corner.thin { width: 23px; height: 23px; }
      .frame .corner.thick { --line: 1.5px; width: 18px; height: 18px; }
      .frame .top { top: 11px; }
      .frame .bottom { bottom: 11px; }
      .frame .left { left: 11px; }
      .frame .right { right: 11px; }
      .content { padding: 14px 16px; }
      .sheet h2 { font-size: 28px; }
      .content .lead { font-size: 15px; }
      .content .person { font-size: 30px; }
      .person::after { width: 200px; }
      .content .achieved { font-size: 20px; }
      .content .version { font-size: 14px; }
      .foot { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: auto; grid-template-areas: 'medal medal' 'date issuer' 'date issuer' 'qr qr'; row-gap: 16px; padding-top: 20px; }
      .foot.bare { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: 'date issuer' 'date issuer' 'qr qr'; column-gap: 16px; }
      .annulled .foot { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: 'stamp stamp' 'date issuer' 'date issuer'; column-gap: 16px; row-gap: 28px; }
      .content .stamp { justify-self: center; margin: 0; font-size: 22px; }
      .medal { width: 82px; height: 102px; }
      .foot dt { min-height: 0; font-size: 13px; }
      .foot dd { font-size: 14px; }
      .foot .signed dd { font-size: 17px; }
      .qr { justify-self: stretch; flex-direction: row; gap: 8px; padding-top: 12px; border-top: 1px solid var(--sheet-thin); text-align: left; }
      .qr .check { display: block; color: var(--sheet-ink); font-size: 14px; font-weight: 600; }
      .qr .at { display: block; }
    }
    @media print {
      @page { size: A4 landscape; margin: 10mm; }
      :root { color-scheme: light; }
      main.open { max-width: none; }
      .sheet { min-height: 680px; box-shadow: none; break-inside: avoid; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }`;
