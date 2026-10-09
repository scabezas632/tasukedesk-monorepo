/** What is shown for a date that cannot be read: one malformed value must not take down the screen that shows it. */
export const UNKNOWN_DATE = '—';

/** A calendar date for the user's language ("31 oct 2026"). `timeZone` is only for tests and for places that must not move with the browser. */
export function formatDate(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) })
    .format(date)
    .replace(/\./g, ''); // es-ES writes "oct." in some engines and "oct" in others: one spelling
}

/** A date and the minute of the day ("31 oct 2026, 09:05"), in the browser's time zone unless one is given. */
export function formatDateTime(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone === undefined ? {} : { timeZone }) }).format(date);
  return `${formatDate(iso, locale, timeZone)}, ${time}`;
}

/** The date line of the planner, in the user's language and without the year ("jueves, 8 de octubre"): the day the agent is working in. `now` is the clock of the panel. */
export function plannerDate(now: number, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', ...(timeZone === undefined ? {} : { timeZone }) }).format(new Date(now));
}

/** The day and the month without the year ("31 oct"), for a place with little room such as a row of the inbox. */
export function formatShortDate(iso: string, locale: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return UNKNOWN_DATE;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(timeZone === undefined ? {} : { timeZone }) })
    .format(date)
    .replace(/\./g, '');
}
