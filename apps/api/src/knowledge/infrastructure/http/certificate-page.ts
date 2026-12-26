import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { publicPageDay } from '../../../shared/infrastructure/http/public-page-moment.js';
import { renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { CertificatePageView } from '../../application/get-certificate-page.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { certificateCopyOf } from './certificate-page.copy.js';
import { renderCertificateSheet, sheetStyles } from './certificate-sheet.js';

/** The card that says first whether it can be trusted, and the list of what to do when nothing answers. */
const STYLES = `
    main.open { max-width: 47.5rem; margin: 0 auto; padding: 0; display: flex; flex-direction: column; gap: 20px; }
    .verdict { max-width: none; margin: 0; display: flex; align-items: flex-start; gap: 16px; padding: 22px 28px; overflow-wrap: anywhere; }
    .verdict > div { min-width: 0; }
    .verdict h1 { margin: 0; }
    .verdict p { margin: 0; color: var(--soft); }
    .mark { flex: none; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 50%; background: var(--done); color: var(--surface); }
    .mark.alert { background: var(--problem); }
    .mark svg { width: 24px; height: 24px; }
    .steps { list-style: none; counter-reset: step; margin: 0; padding: 0; }
    .steps li { counter-increment: step; display: flex; align-items: flex-start; gap: 12px; margin-top: 16px; }
    .steps li::before { content: counter(step); flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 1.5px solid var(--edge); border-radius: 50%; font-size: 14px; font-weight: 700; }
    @media screen and (max-width: 34rem) {
      body, body.on-tint { padding: 16px; }
      body.on-tint { background: var(--tint); }
      main.open { gap: 14px; }
      .on-tint .card, .on-surface .card { border-radius: calc(var(--radius) * 1.5); }
      .on-surface .card { border: 1px solid var(--line); }
      .verdict { gap: 12px; padding: 16px; }
      .verdict h1 { font-size: 1.1875rem; }
      .verdict p { font-size: .9375rem; }
      .mark { width: 36px; height: 36px; }
      .mark svg { width: 20px; height: 20px; }
    }
    @media print {
      body, body.on-tint, body.on-surface, body.on-brand { min-height: 0; padding: 0; background: #ffffff; }
      .verdict { display: none; }
    }`;

const glyph = (path: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const TICK = glyph('M5 12.5l4.5 4.5L19 7');
const CROSS = glyph('M6 6l12 12M18 6L6 18');

/**
 * ADR-0170 §7: the page of a certificate as HTML, with no script: first whether it can be trusted, then the certificate as a sheet. In the look of the product, under the name of its academy and
 * never that of the product (ADR-0116 §6). Every text that is not ours is escaped.
 */
export function renderCertificatePage({ locale, certificate, appearance }: CertificatePageView): string {
  const copy = certificateCopyOf(locale);
  if (certificate === null) {
    const { unavailableTitle: title, unavailableSteps } = copy;
    const steps = unavailableSteps.map((step) => `<li>${escapeHtml(step)}</li>`).join('\n  ');
    return renderPublicPage({ locale, title, productName: '', appearance, styles: STYLES }, `<h1>${escapeHtml(title)}</h1>\n  <ol class="steps">\n  ${steps}\n  </ol>`);
  }
  const { academyName, title: achieved, annulledAt, examNumber, earnedOn, url, design } = certificate;
  const [sheetTitle, brand] = [design.title[locale], certificateBrandOf(appearance)];
  // The day it was earned was already told where the product was; read in UTC it is that one.
  const day = publicPageDay(new Date(`${earnedOn}T00:00:00.000Z`), locale, 'UTC');
  const annulledDay = annulledAt === null ? undefined : publicPageDay(annulledAt, locale, appearance.timeZone);
  const title = copy.titled(annulledDay === undefined ? sheetTitle : copy.annulledCertificate, achieved);
  const description = annulledDay === undefined ? [academyName, day, ...(examNumber === null ? [] : [copy.examVersion(examNumber)])].join(' · ') : copy.annulled(annulledDay);
  const [mark, heading, said] = annulledDay === undefined ? [`<span class="mark">${TICK}</span>`, copy.authentic, copy.issuedBy(academyName)] : [`<span class="mark alert">${CROSS}</span>`, copy.withdrawn, copy.since(annulledDay)];
  const verdict = `<div class="card verdict">${mark}<div><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(said)}</p></div></div>`;
  return renderPublicPage(
    {
      locale, title, productName: academyName, appearance, open: true, styles: `${STYLES}${sheetStyles(brand)}`,
      preview: { title, description, url, siteName: academyName, image: brand.logo },
    },
    `${verdict}\n  ${renderCertificateSheet(certificate, { copy, day, heading: sheetTitle, logo: brand.logo })}`,
  );
}
