import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { publicPageDay } from '../../../shared/infrastructure/http/public-page-moment.js';
import { DONE_ICON, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import type { CertificatePageView, PublicCertificate } from '../../application/get-certificate-page.js';
import { certificateCopyOf } from './certificate-page.copy.js';
import type { CertificatePageCopy } from './certificate-page.copy.js';

/**
 * ADR-0170 §7: the page of a certificate as HTML, with no script. In the look of the product, under the name of its academy and never that of the product (ADR-0116 §6). Every text that is not ours
 * is escaped.
 */
export function renderCertificatePage({ locale, certificate, appearance }: CertificatePageView): string {
  const copy = certificateCopyOf(locale);
  if (certificate === null) {
    const { unavailableTitle: title, unavailable } = copy;
    return renderPublicPage({ locale, title, productName: '', appearance }, `<h1>${escapeHtml(title)}</h1><p class="message">${escapeHtml(unavailable)}</p>`);
  }
  const { academyName, title: achieved, annulledAt, examNumber, url } = certificate;
  // The day it was earned was already told where the product was; read in UTC it is that one.
  const about = [publicPageDay(new Date(`${certificate.earnedOn}T00:00:00.000Z`), locale, 'UTC'), ...(examNumber === null ? [] : [copy.examVersion(examNumber)])];
  const annulled = annulledAt === null ? undefined : copy.annulled(publicPageDay(annulledAt, locale, appearance.timeZone));
  const title = copy.titled(annulled === undefined ? copy.certificate : copy.annulledCertificate, achieved);
  const said = annulled === undefined ? `<div class="message done">${DONE_ICON}<p>${escapeHtml(copy.authentic(academyName))}</p></div>` : `<div class="message alert"><p>${escapeHtml(annulled)}</p></div>`;
  return renderPublicPage(
    { locale, title, productName: academyName, appearance, footer: false, preview: { title, description: annulled ?? [academyName, ...about].join(' · '), url, siteName: academyName, image: logoOf(appearance) } },
    `${bodyOf(certificate, about.join(' · '), copy)}\n  ${said}`,
  );
}

/** Once annulled it has no name, and then it does not say that somebody passed or completed it either. */
function bodyOf({ name, title, examNumber }: PublicCertificate, about: string, copy: CertificatePageCopy): string {
  const whose = name === null ? '' : `<p class="person">${escapeHtml(name)}</p><p>${escapeHtml(examNumber === null ? copy.completed : copy.passed)}</p>`;
  return `<div class="certificate"><h1>${escapeHtml(name === null ? copy.annulledCertificate : copy.certificate)}</h1>${whose}<p class="achieved">${escapeHtml(title)}</p><p>${escapeHtml(about)}</p></div>`;
}

const logoOf = ({ logo }: PublicPageAppearance): string | null => logo.light ?? logo.dark;
