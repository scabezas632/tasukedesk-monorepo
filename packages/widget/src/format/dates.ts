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

/** The year of a date in a time zone (the reader's unless one is given). */
const yearOf = (date: Date, timeZone: string | undefined): string =>
  new Intl.DateTimeFormat('en-US', { year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) }).format(date);

/** A day for a list, such as «12 oct»: the year only when it is not the current one («30 dic 2025»), so a narrow row keeps it on one line. */
export function formatShortDay(iso: string, locale: Locale, now: Date, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (yearOf(date, timeZone) !== yearOf(now, timeZone)) return format(iso, locale, timeZone, false);
  return new Intl.DateTimeFormat(TAGS[locale], { day: 'numeric', month: 'short', ...(timeZone === undefined ? {} : { timeZone }) })
    .format(date)
    .replace('.', '');
}

/** A day such as «12 oct 2026», in the reader's time zone unless one is given. */
export const formatDay = (iso: string, locale: Locale, timeZone?: string): string => format(iso, locale, timeZone, false);

/** A day written whole, such as «25 de diciembre de 2026», in the reader's time zone unless one is given: that of a certificate, as its public page writes it. */
export function formatLongDay(iso: string, locale: Locale, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(TAGS[locale], { day: 'numeric', month: 'long', year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) }).format(date);
}

/** A day with its weekday, such as «sábado 2 de enero», in the reader's time zone unless one is given: the day something is planned for. */
export function formatWeekday(iso: string, locale: Locale, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(TAGS[locale], { weekday: 'long', day: 'numeric', month: 'long', ...(timeZone === undefined ? {} : { timeZone }) })
    .format(date)
    .replace(/, (?=\d)/, ' '); // engines write «sábado, 2 de enero»; the widget writes it as it is said
}

/** A month such as «octubre de 2026», in the reader's time zone unless one is given. */
export function formatMonth(iso: string, locale: Locale, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(TAGS[locale], { month: 'long', year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) }).format(date);
}

/** A day and a time such as «12 oct 2026, 09:14». */
export const formatDayTime = (iso: string, locale: Locale, timeZone?: string): string => format(iso, locale, timeZone, true);

/** A time of day such as «09:14», in the reader's time zone unless one is given: under a chat bubble, whose day the separator above says. */
export function formatTime(iso: string, locale: Locale, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(TAGS[locale], { hour: '2-digit', minute: '2-digit', ...(timeZone === undefined ? {} : { timeZone }) }).format(date);
}

/** Whether a date falls on the day of `now`, in the reader's time zone unless one is given. */
export function isSameDay(iso: string, now: Date, timeZone?: string): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  const day = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'numeric', day: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) });
  return day.format(date) === day.format(now);
}
