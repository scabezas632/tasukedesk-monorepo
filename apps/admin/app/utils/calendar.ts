/**
 * The days of the calendar of `UiDateRange`, written as `YYYY-MM-DD`: calendar days, not instants, so they are counted in UTC and never move with a time zone (what a day means as
 * instants is the caller's: `utils/date-range.ts` for the inbox, `utils/satisfaction-report.ts` for the reports). Weeks run from Monday to Sunday.
 */

/** A range of days, both included. Either end may be missing: a start alone runs on with no end; an end alone (an old address of the inbox) has no start. */
export interface DayRange {
  readonly start?: string;
  readonly end?: string;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

const toUtc = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (instant: number): string => new Date(instant).toISOString().slice(0, 10);

/** Whether a value is a calendar day that exists, written as `YYYY-MM-DD`. */
export function isDay(value: string): boolean {
  if (!DAY.test(value)) return false;
  const instant = toUtc(value);
  return !Number.isNaN(instant) && fromUtc(instant) === value;
}

export const addDays = (day: string, days: number): string => fromUtc(toUtc(day) + days * DAY_MS);

/** The same day of the month `months` away, or the last day of that month when it is shorter (31 January + 1 month is 28 or 29 February). */
export function addMonths(day: string, months: number): string {
  const date = new Date(toUtc(day));
  const first = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1);
  const target = new Date(first);
  const length = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  return fromUtc(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), Math.min(date.getUTCDate(), length)));
}

/** The month of a day, as `YYYY-MM`. */
export const monthOf = (day: string): string => day.slice(0, 7);

/** How many days a day lies after the Monday of its week (0 on Monday, 6 on Sunday). */
const weekdayIndex = (day: string): number => (new Date(toUtc(day)).getUTCDay() + 6) % 7;

export const startOfWeek = (day: string): string => addDays(day, -weekdayIndex(day));
export const endOfWeek = (day: string): string => addDays(day, 6 - weekdayIndex(day));

/** A month (`YYYY-MM`) in weeks from Monday to Sunday: each week seven cells, `null` where the day belongs to the month before or after. */
export function monthWeeks(month: string): Array<Array<string | null>> {
  const first = `${month}-01`;
  const last = addDays(addMonths(first, 1), -1);
  const weeks: Array<Array<string | null>> = [];
  for (let monday = startOfWeek(first); monday <= last; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, index) => {
      const day = addDays(monday, index);
      return monthOf(day) === month ? day : null;
    }));
  }
  return weeks;
}

/**
 * The range after a day is picked. A start with no end takes a day on or after it as its end (the same day is a range of one day); a day before it starts again. An end with no
 * start takes a day on or before it as its start. Anything else (nothing picked yet, a range with both ends, a day on the wrong side) starts a new range from that day, with no end.
 */
export function pickDay(range: DayRange, day: string): DayRange {
  if (range.start !== undefined && range.end === undefined && day >= range.start) return { start: range.start, end: day };
  if (range.start === undefined && range.end !== undefined && day <= range.end) return { start: day, end: range.end };
  return { start: day };
}

/** Where a day lies in a range: one of its ends, both (a range of one day), between them, or out of it. */
export function rangePosition(range: DayRange, day: string): 'start' | 'end' | 'single' | 'inside' | undefined {
  const { start, end } = range;
  if (day === start && day === end) return 'single';
  if (day === start) return 'start';
  if (day === end) return 'end';
  if (start !== undefined && end !== undefined && day > start && day < end) return 'inside';
  return undefined;
}
