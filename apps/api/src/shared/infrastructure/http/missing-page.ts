import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../kernel/public-page-appearance.js';
import type { CustomerLanguage } from '../../kernel/reply-settings.js';
import { escapeHtml } from './escape-html.js';
import { renderPublicPage } from './public-page.js';

const COPY: Readonly<Record<CustomerLanguage, { readonly title: string; readonly next: string }>> = {
  es: { title: 'Esta página no existe', next: 'Revisa que la dirección esté completa.' },
  en: { title: 'This page does not exist', next: 'Check that the address is complete.' },
};

/** What a public address without a page says. It is of nobody: it cannot say whose it would be. */
export function renderMissingPage(locale: CustomerLanguage): string {
  const { title, next } = COPY[locale];
  return renderPublicPage({ locale, title, productName: '', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }, `<h1>${escapeHtml(title)}</h1><p class="message">${escapeHtml(next)}</p>`);
}
