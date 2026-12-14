import { CustomerLanguage } from './reply-settings.js';

/** The language of a page a customer opens from an e-mail (ADR-0086 §3, ADR-0145 §6): English when the browser asks for it first, Spanish otherwise. */
export function publicPageLocaleOf(acceptLanguage: string | undefined): CustomerLanguage {
  const first = acceptLanguage?.split(',')[0]?.trim().toLowerCase() ?? '';
  return first.startsWith('en') ? CustomerLanguage.EN : CustomerLanguage.ES;
}
