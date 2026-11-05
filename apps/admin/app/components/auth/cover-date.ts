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
    iso: new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...zone }).format(date),
    day: part({ day: 'numeric' }),
    month: part({ month: 'long' }),
    shortMonth: part({ month: 'short' }).replace(/\./g, ''), // es-ES writes "nov." in some engines and "nov" in others: one spelling
    weekday: part({ weekday: 'long' }),
  };
}
