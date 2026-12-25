import type { CustomerLanguage } from '../../kernel/reply-settings.js';

const FORMATS: Readonly<Record<CustomerLanguage, { readonly locale: string; readonly time: Intl.DateTimeFormatOptions; readonly join: (day: string, hour: string) => string }>> = {
  es: { locale: 'es-CL', time: { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, join: (day, hour) => `${day} a las ${hour}` },
  en: { locale: 'en-US', time: { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }, join: (day, hour) => `${day} at ${hour}` },
};

/**
 * ADR-0163 §8: until when a link serves, as a customer reads it: the day and the hour in the zone of the product's calendar, since a day alone would promise the hours of
 * it the link no longer works. In UTC, which is nobody's clock, the zone is written too. A link lives 14 or 30 days, so the year says nothing.
 */
export function publicPageMoment(at: Date, language: CustomerLanguage, timeZone: string): string {
  const { locale, time, join } = FORMATS[language];
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone }).format(at);
  const hour = new Intl.DateTimeFormat(locale, { ...time, timeZone }).format(at).replace(/\s/gu, ' ');
  return `${join(day, hour)}${timeZone === 'UTC' ? ' (UTC)' : ''}`;
}

/** ADR-0170 §7: the day something was, with its year, in the zone of the product: what is dated so stays. */
export const publicPageDay = (at: Date, language: CustomerLanguage, timeZone: string): string =>
  new Intl.DateTimeFormat(FORMATS[language].locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone }).format(at);
