/** The parts of today's date the cover of the sign-in frame writes in the planner face: the day large, the month and the weekday beside it, and a short month for the phone's strip. */
export interface CoverDate {
  /** `YYYY-MM-DD`, for the `datetime` of the `<time>` element. */
  readonly iso: string;
  readonly day: string;
  readonly month: string;
  readonly shortMonth: string;
  readonly weekday: string;
}

/** `now` is the clock of the visit; `timeZone` is only for tests: the cover shows the day where the browser is. */
export function coverDate(now: number, locale: string, timeZone?: string): CoverDate {
  const date = new Date(now);
  const zone = timeZone === undefined ? {} : { timeZone };
  const part = (options: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat(locale, { ...options, ...zone }).format(date);
  return {
    iso: isoDay(date, zone),
    day: part({ day: 'numeric' }),
    month: part({ month: 'long' }),
    shortMonth: part({ month: 'short' }).replace(/\./g, ''), // es-ES writes "nov." in some engines and "nov" in others: one spelling
    weekday: part({ weekday: 'long' }),
  };
}

/**
 * `YYYY-MM-DD` from the parts of the day in the zone, in Latin digits whatever the locale: built from the parts, never from how one locale happens to write a date.
 * An engine that leaves a part out is a fault, not a day to guess: it throws rather than write a malformed `datetime`.
 */
function isoDay(date: Date, zone: Intl.DateTimeFormatOptions): string {
  const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: '2-digit', day: '2-digit', numberingSystem: 'latn', ...zone }).formatToParts(date);
  const part = (type: 'year' | 'month' | 'day'): string => {
    const value = parts.find((entry) => entry.type === type)?.value;
    if (value === undefined || value === '') throw new Error(`The date engine wrote no ${type} for the cover's ISO day`);
    return value;
  };
  return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}`;
}
