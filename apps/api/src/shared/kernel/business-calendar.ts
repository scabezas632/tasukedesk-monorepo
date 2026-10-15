import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { dayOfWall, firstInstantAtOrAfter, isKnownTimeZone, isoWeekdayOfDay, MS_PER_DAY, MS_PER_MINUTE, offsetChangeDaysBetween, wallOf } from './zoned-time.js';

/** ISO order: index 0 is Monday, so `WEEKDAYS[isoWeekday - 1]`. */
export const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** Opening hours of one day, local `HH:MM` with minute precision: `start` included, `end` excluded. `end` may be `24:00`; an interval never crosses midnight. */
export interface LocalInterval {
  readonly start: string;
  readonly end: string;
}

export type WeeklySchedule = Readonly<Record<Weekday, readonly LocalInterval[]>>;

export interface BusinessCalendarProps {
  /** IANA zone, e.g. `America/Santiago`; offsets and DST come from it. */
  readonly timeZone: string;
  /** A missing day is closed. */
  readonly weeklySchedule: Readonly<Partial<Record<Weekday, readonly LocalInterval[]>>>;
  /** Local dates `YYYY-MM-DD`, each a whole day closed in the calendar's zone. */
  readonly holidays?: readonly string[];
}

/** Why a calendar cannot be built. Names a kind, never the value. */
export type BusinessCalendarProblem =
  | 'UNKNOWN_TIME_ZONE'
  | 'INVALID_TIME'
  | 'EMPTY_INTERVAL'
  | 'OVERLAPPING_INTERVALS'
  | 'INVALID_HOLIDAY'
  | 'NO_OPENING_HOURS';

/** ADR-0058 §8: Monday to Friday, 09:00 to 18:00. */
const DEFAULT_DAY: readonly LocalInterval[] = [{ start: '09:00', end: '18:00' }];

interface MinuteInterval {
  readonly start: number;
  readonly end: number;
}

/** Instants (epoch milliseconds) of one opening on one local date: `start` included, `end` excluded. */
interface OpenSpan {
  readonly start: number;
  readonly end: number;
}

const TIME = /^(\d{2}):(\d{2})$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * The business calendar of a product (ADR-0058 §2): a zone, weekly opening hours and holidays. Every SLA clock (the customer's targets on the ticket and the
 * level targets of an escalation) counts only the time it is open. Kept in the kernel because three contexts read it: products stores and validates it,
 * ticketing and escalations run their clocks with it. Pure: it never reads the time, callers pass instants.
 *
 * Business time is real elapsed time: an instant is open when its local date is not a holiday and its local time is inside an interval of that weekday. So
 * a spring-forward night makes an interval that spans it one hour shorter and a fall-back night one hour longer. The boundaries of an interval are the
 * first instant at or after each local time (`firstInstantAtOrAfter`): a time skipped by a spring-forward gap opens or closes when the gap ends, and a time
 * that happens twice opens or closes on its first occurrence, so an interval that lies entirely inside a repeated hour counts once.
 */
export class BusinessCalendar {
  private constructor(
    readonly timeZone: string,
    readonly weeklySchedule: WeeklySchedule,
    readonly holidays: readonly string[],
    private readonly minutesByWeekday: readonly (readonly MinuteInterval[])[],
    private readonly holidayDays: ReadonlySet<number>,
    private readonly weeklyOpenMinutes: number,
  ) {}

  static create(props: BusinessCalendarProps): Result<BusinessCalendar, BusinessCalendarProblem> {
    if (!isKnownTimeZone(props.timeZone)) return Err('UNKNOWN_TIME_ZONE');

    const schedule = {} as Record<Weekday, readonly LocalInterval[]>;
    const minutesByWeekday: (readonly MinuteInterval[])[] = [];
    let weeklyOpenMinutes = 0;
    for (const weekday of WEEKDAYS) {
      const parsed = parseDay(props.weeklySchedule[weekday] ?? []);
      if (parsed.isErr()) return parsed;
      const minutes = parsed.unwrap();
      minutesByWeekday.push(minutes);
      schedule[weekday] = Object.freeze(minutes.map((interval) => Object.freeze({ start: formatTime(interval.start), end: formatTime(interval.end) })));
      weeklyOpenMinutes += minutes.reduce((sum, interval) => sum + interval.end - interval.start, 0);
    }
    if (weeklyOpenMinutes === 0) return Err('NO_OPENING_HOURS');

    const holidayDays = new Set<number>();
    for (const holiday of props.holidays ?? []) {
      const day = parseDate(holiday);
      if (day === undefined) return Err('INVALID_HOLIDAY');
      holidayDays.add(day);
    }
    const holidays = Object.freeze([...new Set(props.holidays ?? [])].sort());

    return Ok(new BusinessCalendar(props.timeZone, Object.freeze(schedule), holidays, minutesByWeekday, holidayDays, weeklyOpenMinutes));
  }

  /** ADR-0058 §8: Monday to Friday 09:00 to 18:00, no holidays, in the zone chosen by whoever creates the product. */
  static defaultIn(timeZone: string): Result<BusinessCalendar, BusinessCalendarProblem> {
    return BusinessCalendar.create({
      timeZone,
      weeklySchedule: { MONDAY: DEFAULT_DAY, TUESDAY: DEFAULT_DAY, WEDNESDAY: DEFAULT_DAY, THURSDAY: DEFAULT_DAY, FRIDAY: DEFAULT_DAY },
    });
  }

  isOpenAt(instant: Date): boolean {
    const at = millisecondsOf(instant);
    const day = dayOfWall(wallOf(this.timeZone, at));
    // A fall-back that crosses midnight backwards (00:30 back to 23:30) gives an instant yesterday's date after the next date's first interval has
    // already begun, so the next date is checked too. (Santiago falls back from 24:00 to 23:00: its repeated hour is wholly the earlier date.)
    return [day, day + 1].some((candidate) => this.openSpansOf(candidate).some((span) => span.start <= at && at < span.end));
  }

  /** `instant` itself when it is open; otherwise the next instant the calendar opens. */
  nextOpening(instant: Date): Date {
    return this.addBusinessMinutes(instant, 0);
  }

  /**
   * The instant at which `minutes` of business time have elapsed since `from` (a due instant). From a closed instant the count starts at the next opening;
   * a count that ends exactly at a closing is due at that closing, not at the next opening. `minutes` is a whole, non-negative number: targets are stored
   * in whole business minutes, so anything else is a programming error and throws.
   */
  addBusinessMinutes(from: Date, minutes: number): Date {
    if (!Number.isSafeInteger(minutes) || minutes < 0) throw new RangeError('Business minutes must be a non-negative integer');
    const start = millisecondsOf(from);
    let remaining = minutes * MS_PER_MINUTE;
    const firstDay = dayOfWall(wallOf(this.timeZone, start));
    const lastDay = firstDay + this.dayBudgetFor(minutes);
    for (let day = firstDay; day <= lastDay; day += 1) {
      for (const span of this.openSpansOf(day)) {
        const begin = Math.max(span.start, start);
        if (span.end <= begin) continue;
        if (remaining <= span.end - begin) return new Date(begin + remaining);
        remaining -= span.end - begin;
      }
    }
    // Unreachable: `create` refuses a week with no opening hours, and the budget covers every holiday plus twice the weeks the count needs.
    throw new Error(`Business calendar found no end within ${lastDay - firstDay} days`);
  }

  /**
   * Business minutes in `[from, to)`; 0 when `to` is not after `from`. Exact, so it can be fractional when the instants are not whole minutes apart.
   *
   * The local dates at both ends are walked; the dates between them, whose openings lie wholly inside the range, are counted by whole weeks and then
   * corrected only on the dates where that count can be wrong: holidays and the dates around an offset change of the zone. So the cost grows with the
   * holidays and offset changes in the range, not with its length (a century apart is about two hundred corrections, not 36 500 days).
   */
  businessMinutesBetween(from: Date, to: Date): number {
    const start = millisecondsOf(from);
    const end = millisecondsOf(to);
    if (end <= start) return 0;
    const firstDay = dayOfWall(wallOf(this.timeZone, start));
    const endDay = dayOfWall(wallOf(this.timeZone, end));
    // One more day than `to`'s date for the same reason as `isOpenAt`.
    const lastDay = endDay + 1;
    // Openings of the dates in `[innerFirst, innerEnd)` start after `from` and end before `to`: the wall time runs back by less than a day at a fall-back
    // and skips less than a day at a gap, so two dates of margin on each side are enough.
    const innerFirst = firstDay + 2;
    const innerEnd = endDay - 2;
    if (innerEnd - innerFirst < 7) return this.openTimeWithin(firstDay, lastDay, start, end) / MS_PER_MINUTE;
    const edges = this.openTimeWithin(firstDay, innerFirst - 1, start, end) + this.openTimeWithin(innerEnd, lastDay, start, end);
    return (edges + this.openTimeOfWholeDays(innerFirst, innerEnd)) / MS_PER_MINUTE;
  }

  /** Milliseconds open in `[start, end)` on the local dates `firstDay` to `lastDay` (both included), walked date by date. */
  private openTimeWithin(firstDay: number, lastDay: number, start: number, end: number): number {
    let total = 0;
    for (let day = firstDay; day <= lastDay; day += 1) {
      for (const span of this.openSpansOf(day)) {
        const overlap = Math.min(span.end, end) - Math.max(span.start, start);
        if (overlap > 0) total += overlap;
      }
    }
    return total;
  }

  /**
   * Milliseconds open on the whole local dates `[firstDay, endDay)`. Every run of seven dates holds each weekday once, so the nominal hours are whole weeks
   * plus the remaining dates; a date gets its real openings instead (`openSpansOf`) only when it is a holiday or near an offset change, the only dates
   * whose real time differs from the nominal hours of their weekday. Near means three dates either way of the UTC day of the change, which covers the
   * widest offset (14 h) and the day either side that `firstInstantAtOrAfter` looks at.
   */
  private openTimeOfWholeDays(firstDay: number, endDay: number): number {
    const days = endDay - firstDay;
    let total = Math.floor(days / 7) * this.weeklyOpenMinutes * MS_PER_MINUTE;
    for (let day = firstDay + days - (days % 7); day < endDay; day += 1) total += this.nominalOpenTimeOf(day);

    const corrected = new Set<number>();
    for (const holiday of this.holidayDays) if (holiday >= firstDay && holiday < endDay) corrected.add(holiday);
    for (const change of offsetChangeDaysBetween(this.timeZone, (firstDay - 4) * MS_PER_DAY, (endDay + 4) * MS_PER_DAY)) {
      const changeDay = Math.floor(change / MS_PER_DAY);
      for (let day = Math.max(firstDay, changeDay - 3); day <= Math.min(endDay - 1, changeDay + 4); day += 1) corrected.add(day);
    }
    for (const day of corrected) {
      const real = this.openSpansOf(day).reduce((sum, span) => sum + span.end - span.start, 0);
      total += real - this.nominalOpenTimeOf(day);
    }
    return total;
  }

  /** Milliseconds of the opening hours of the weekday of a local date, as written (no holiday, no offset change). */
  private nominalOpenTimeOf(day: number): number {
    const intervals = this.minutesByWeekday[isoWeekdayOfDay(day) - 1] ?? [];
    return intervals.reduce((sum, interval) => sum + interval.end - interval.start, 0) * MS_PER_MINUTE;
  }

  /** The openings of one local date as instants, in order; none on a holiday, and none for an interval that a spring-forward gap swallows whole. */
  private openSpansOf(day: number): readonly OpenSpan[] {
    if (this.holidayDays.has(day)) return [];
    const intervals = this.minutesByWeekday[isoWeekdayOfDay(day) - 1] ?? [];
    const midnight = day * MS_PER_DAY;
    const spans: OpenSpan[] = [];
    for (const interval of intervals) {
      const start = firstInstantAtOrAfter(this.timeZone, midnight + interval.start * MS_PER_MINUTE);
      const end = firstInstantAtOrAfter(this.timeZone, midnight + interval.end * MS_PER_MINUTE);
      if (end > start) spans.push({ start, end });
    }
    return spans;
  }

  /**
   * How many local dates a count may need to walk, so a loop can never run forever: every holiday, plus twice the weeks the nominal hours need (a DST gap
   * can shorten a week), plus two weeks of slack.
   */
  private dayBudgetFor(minutes: number): number {
    return this.holidayDays.size + 14 * (Math.ceil(minutes / this.weeklyOpenMinutes) + 1) + 14;
  }
}

function parseDay(intervals: readonly LocalInterval[]): Result<readonly MinuteInterval[], BusinessCalendarProblem> {
  const parsed: MinuteInterval[] = [];
  for (const interval of intervals) {
    const start = parseTime(interval.start);
    const end = parseTime(interval.end);
    if (start === undefined || end === undefined || start === 24 * 60) return Err('INVALID_TIME');
    if (end <= start) return Err('EMPTY_INTERVAL');
    parsed.push({ start, end });
  }
  parsed.sort((a, b) => a.start - b.start);
  for (let index = 1; index < parsed.length; index += 1) {
    const previous = parsed[index - 1];
    const current = parsed[index];
    if (previous !== undefined && current !== undefined && current.start < previous.end) return Err('OVERLAPPING_INTERVALS');
  }
  return Ok(parsed);
}

/** Minutes since local midnight of `HH:MM`, `24:00` included (the end of a day); `undefined` when it is not a time. */
function parseTime(text: string): number | undefined {
  const match = TIME.exec(text);
  if (match === null) return undefined;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours === 24 && minutes === 0) return 24 * 60;
  if (hours > 23 || minutes > 59) return undefined;
  return hours * 60 + minutes;
}

function formatTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Day number of a real `YYYY-MM-DD` date; `undefined` for anything else (`2026-02-30` included). */
function parseDate(text: string): number | undefined {
  const match = DATE.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.getTime() / MS_PER_DAY;
}

function millisecondsOf(instant: Date): number {
  const milliseconds = instant.getTime();
  if (!Number.isFinite(milliseconds)) throw new RangeError('Invalid date');
  return milliseconds;
}
