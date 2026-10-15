/**
 * Wall-clock arithmetic in an IANA time zone with `Intl` only (Node ships the full ICU data; no date library, Temporal is not unflagged yet). Pure and
 * deterministic for a given tzdata: no `Date.now()`, no system zone.
 *
 * A "wall" value is the local date and time written as milliseconds since 1970-01-01T00:00 of that zone's calendar, read as if it were UTC
 * (`Date.UTC(year, month, day, hour, minute, second)`), so local dates and times can be added and compared with plain integers.
 */

export const MS_PER_MINUTE = 60_000;
export const MS_PER_DAY = 86_400_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Whether `Intl` knows the zone (an IANA name such as `America/Santiago`, or `UTC`). */
export function isKnownTimeZone(timeZone: string): boolean {
  if (timeZone === '') return false;
  try {
    formatterFor(timeZone);
    return true;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
}

/** The wall value of an instant in the zone. Exact to the millisecond: zone offsets are whole seconds. */
export function wallOf(timeZone: string, instant: number): number {
  const fields: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') fields[part.type] = Number(part.value);
  }
  const wholeSeconds = Date.UTC(fields.year ?? 0, (fields.month ?? 1) - 1, fields.day ?? 1, fields.hour ?? 0, fields.minute ?? 0, fields.second ?? 0);
  const milliseconds = ((instant % 1000) + 1000) % 1000;
  return wholeSeconds + milliseconds;
}

function offsetAt(timeZone: string, instant: number): number {
  return wallOf(timeZone, instant) - instant;
}

/**
 * The first instant whose wall value is at or after `wall`. It is the instant that wall time names, with the two DST corner cases resolved in one rule:
 * - a wall time that happens twice (fall back) is its FIRST occurrence;
 * - a wall time that never happens (spring forward gap) is the instant the gap ends (02:30 on a night that jumps from 02:00 to 03:00 is 03:00).
 * Monotonic in `wall`, which is what keeps the intervals built from it ordered and the business-time arithmetic consistent.
 */
export function firstInstantAtOrAfter(timeZone: string, wall: number): number {
  // The offsets on either side of any change near this wall time; a day either way covers every real transition (Samoa skipped a whole day in 2011).
  const offsets = [...new Set([offsetAt(timeZone, wall - MS_PER_DAY), offsetAt(timeZone, wall), offsetAt(timeZone, wall + MS_PER_DAY)])];
  const exact = offsets.map((offset) => wall - offset).filter((instant) => wallOf(timeZone, instant) === wall);
  if (exact.length > 0) return Math.min(...exact);
  // In a gap: the wall time is skipped. Between `low` (wall before it) and `high` (wall after it) the wall value only grows, so bisect for the jump.
  let low = wall - Math.max(...offsets);
  let high = wall - Math.min(...offsets);
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (wallOf(timeZone, middle) >= wall) high = middle;
    else low = middle;
  }
  return high;
}

/** The local calendar day of a wall value, as a day number since 1970-01-01 (negative before it). */
export function dayOfWall(wall: number): number {
  return Math.floor(wall / MS_PER_DAY);
}

/** ISO weekday of a day number: 1 is Monday, 7 is Sunday (1970-01-01 was a Thursday). */
export function isoWeekdayOfDay(day: number): number {
  return ((((day + 3) % 7) + 7) % 7) + 1;
}
