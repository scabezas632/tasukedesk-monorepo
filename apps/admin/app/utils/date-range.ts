/**
 * ADR-0128 §4: the date ranges of the inbox. People pick days («from the 1st to the 30th», both included); the API takes instants, `from` included and `to` excluded. A day
 * is cut in the time zone the panel shows dates in (the agent's preference, else the browser's), so «the 30th» ends at the agent's midnight, not at UTC's.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The calendar day an instant falls on in `timeZone`, as `YYYY-MM-DD`. */
export function dayOf(instant: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(instant));
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** How far `timeZone` is ahead of UTC at an instant, in milliseconds. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(instant));
  const value = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
  return wall - (instant - (instant % 1000));
}

/**
 * The first instant of a calendar day in `timeZone`; `undefined` for a value that is not a day. Midnight read with the offset before and after any change on that day: the
 * earliest of the two that falls on the day (a day that starts in a skipped hour starts when the clocks land, 01:00).
 */
export function startOfDay(day: string, timeZone: string): number | undefined {
  const match = DAY.exec(day);
  if (match === null) return undefined;
  const wall = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(wall) || new Date(wall).toISOString().slice(0, 10) !== day) return undefined;
  const first = wall - offsetAt(wall, timeZone);
  const second = wall - offsetAt(first, timeZone);
  const onTheDay = [first, second].filter((instant) => dayOf(instant, timeZone) === day);
  return onTheDay.length === 0 ? first : Math.min(...onTheDay);
}

/** The day after a calendar day. */
export const dayAfter = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** The day before a calendar day. */
export const dayBefore = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The range of instants that two picked days cover, both included: `from` at the start of its day, `to` at the start of the day after it. */
export function rangeOfDays(from: string | undefined, to: string | undefined, timeZone: string): { from?: string; to?: string } {
  const start = from === undefined || from === '' ? undefined : startOfDay(from, timeZone);
  const end = to === undefined || to === '' ? undefined : startOfDay(dayAfter(to), timeZone);
  return { ...(start === undefined ? {} : { from: new Date(start).toISOString() }), ...(end === undefined ? {} : { to: new Date(end).toISOString() }) };
}

/** The days a range of instants covers, both included, to show in the pickers: the day of `from`, and the day of the last instant before `to`. */
export function daysOfRange(from: string | undefined, to: string | undefined, timeZone: string): { from?: string; to?: string } {
  const start = from === undefined ? undefined : Date.parse(from);
  const end = to === undefined ? undefined : Date.parse(to);
  return {
    ...(start === undefined || Number.isNaN(start) ? {} : { from: dayOf(start, timeZone) }),
    ...(end === undefined || Number.isNaN(end) ? {} : { to: dayOf(end - 1, timeZone) }),
  };
}
