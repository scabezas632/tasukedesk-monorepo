/** A calendar date for the user's language ("31 oct 2026"). `timeZone` is only for tests and for places that must not move with the browser. */
export function formatDate(iso: string, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', ...(timeZone === undefined ? {} : { timeZone }) })
    .format(new Date(iso))
    .replace(/\./g, ''); // es-ES writes "oct." in some engines and "oct" in others: one spelling
}

/** A date and the minute of the day ("31 oct 2026, 09:05"), in the browser's time zone unless one is given. */
export function formatDateTime(iso: string, locale: string, timeZone?: string): string {
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(timeZone === undefined ? {} : { timeZone }) }).format(new Date(iso));
  return `${formatDate(iso, locale, timeZone)}, ${time}`;
}
