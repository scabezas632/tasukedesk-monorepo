import { MS_PER_DAY, dayOfWall, isoWeekdayOfDay } from '../../shared/kernel/zoned-time.js';

/** A day, not a moment: `YYYY-MM-DD`, counted in UTC, like the day an article is reviewed. */
export type RequestDay = string;

/** ADR-0191 §1, proposed there and pending the legal review. */
export const ANSWER_DAYS = 30;
export const EXTENSION_DAYS = 30;
export const FREEZE_WORKING_DAYS = 2;
/** How many days before the deadline the bell reminds of it; 0 is the day itself. */
export const REMINDER_DAYS = [7, 2, 0] as const;
export type ReminderDaysLeft = (typeof REMINDER_DAYS)[number];
/** Longer ago than this is a mistyped year. */
const MAX_DAYS_AGO = 365;

const SATURDAY = 6;

export const dayOf = (at: Date): RequestDay => at.toISOString().slice(0, 10);
const startOf = (day: RequestDay): Date => new Date(`${day}T00:00:00.000Z`);
const plusDays = (day: RequestDay, days: number): RequestDay => dayOf(new Date(startOf(day).getTime() + days * MS_PER_DAY));

/** The same day of the next month, or the last one of a shorter month. */
function nextMonth(day: RequestDay): RequestDay {
  const [year, month, date] = [startOf(day).getUTCFullYear(), startOf(day).getUTCMonth() + 1, startOf(day).getUTCDate()];
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return dayOf(new Date(Date.UTC(year, month, Math.min(date, last))));
}

/** Monday to Friday. No holiday is known here, so the day may only come out earlier than the law asks, never later. */
function plusWorkingDays(day: RequestDay, days: number): RequestDay {
  let [current, left] = [day, days];
  while (left > 0) {
    current = plusDays(current, 1);
    if (isoWeekdayOfDay(dayOfWall(startOf(current).getTime())) < SATURDAY) left -= 1;
  }
  return current;
}

/** The last day to answer: 30 days from the day the person asked, or one month when it is less; two working days to freeze. */
export function answerDayOf(kind: string, askedOn: RequestDay): RequestDay {
  if (kind === 'RESTRICTION') return plusWorkingDays(askedOn, FREEZE_WORKING_DAYS);
  const [days, month] = [plusDays(askedOn, ANSWER_DAYS), nextMonth(askedOn)];
  return month < days ? month : days;
}

export const extendedDayOf = (dueOn: RequestDay): RequestDay => plusDays(dueOn, EXTENSION_DAYS);

export interface ReminderDay {
  readonly daysLeft: ReminderDaysLeft;
  readonly day: RequestDay;
}

export const reminderDaysOf = (dueOn: RequestDay): readonly ReminderDay[] => REMINDER_DAYS.map((daysLeft) => ({ daysLeft, day: plusDays(dueOn, -daysLeft) }));

/** A day of the calendar of the last year. Tomorrow counts too: it already is, for somebody ahead of UTC. */
export function isRequestDay(day: string, now: Date): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const start = startOf(day);
  if (Number.isNaN(start.getTime()) || dayOf(start) !== day) return false; // February 30th
  return day <= plusDays(dayOf(now), 1) && day >= plusDays(dayOf(now), -MAX_DAYS_AGO);
}
