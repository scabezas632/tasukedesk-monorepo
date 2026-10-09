import type { Locale } from '../i18n/messages.js';

const TAGS: Record<Locale, string> = { es: 'es-ES', en: 'en-US' };

function format(iso: string, locale: Locale, timeZone: string | undefined, withTime: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(TAGS[locale], {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
    ...(timeZone === undefined ? {} : { timeZone }),
  })
    .format(date)
    .replace('.', ''); // some engines abbreviate Spanish months with a period ("oct."); the widget writes them plain
}

/** A day such as «12 oct 2026», in the reader's time zone unless one is given. */
export const formatDay = (iso: string, locale: Locale, timeZone?: string): string => format(iso, locale, timeZone, false);

/** A day and a time such as «12 oct 2026, 09:14». */
export const formatDayTime = (iso: string, locale: Locale, timeZone?: string): string => format(iso, locale, timeZone, true);
