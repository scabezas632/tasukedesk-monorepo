import { firstInstantAtOrAfter, MS_PER_DAY, wallOf } from '../../shared/kernel/zoned-time.js';
import type { ReportTimeStep } from '../domain/report-card.js';

/** A day, a week or a month of a report: the local date it starts on, which names it, and the part of it that is in the period, `[from, to)`. */
export interface ReportTimeSlice {
  readonly key: string;
  readonly from: Date;
  readonly to: Date;
}

/** 1970-01-01, day 0 of a wall value, was a Thursday: three days after a Monday. */
const DAYS_AFTER_MONDAY = 3;

/** The wall value at which the step that holds `wall` starts. A week starts on Monday. */
function startOf(step: ReportTimeStep, wall: number): number {
  const day = Math.floor(wall / MS_PER_DAY);
  if (step === 'DAY') return day * MS_PER_DAY;
  if (step === 'WEEK') return (day - ((day + DAYS_AFTER_MONDAY) % 7)) * MS_PER_DAY;
  const date = new Date(wall);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

function nextOf(step: ReportTimeStep, start: number): number {
  if (step !== 'MONTH') return start + (step === 'DAY' ? 1 : 7) * MS_PER_DAY;
  const date = new Date(start);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
}

/** The slices of `[from, to)` in the zone of the product, in order and without holes: a day in which the clocks change lasts 23 or 25 hours. */
export function timeSlicesOf(timeZone: string, step: ReportTimeStep, from: Date, to: Date): ReportTimeSlice[] {
  const slices: ReportTimeSlice[] = [];
  let start = startOf(step, wallOf(timeZone, from.getTime()));
  let opens = from.getTime();
  while (opens < to.getTime()) {
    const next = nextOf(step, start);
    const closes = Math.min(firstInstantAtOrAfter(timeZone, next), to.getTime());
    slices.push({ key: new Date(start).toISOString().slice(0, 10), from: new Date(opens), to: new Date(closes) });
    start = next;
    opens = closes;
  }
  return slices;
}

/** The slice an instant is in, by bisection: a year has 366 days and a report thousands of tickets. */
export function sliceAt(slices: readonly ReportTimeSlice[], instant: Date): ReportTimeSlice | undefined {
  let low = 0;
  let high = slices.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const slice = slices[middle] as ReportTimeSlice;
    if (instant < slice.from) high = middle - 1;
    else if (instant >= slice.to) low = middle + 1;
    else return slice;
  }
  return undefined;
}
