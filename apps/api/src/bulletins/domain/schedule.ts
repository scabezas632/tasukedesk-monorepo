/**
 * ADR-0173 §2: when a maintenance is, and since when the customers see it. A draft may not say its hours yet. `visibleFrom` is `null` when they see it since it is published: one
 * told a month before need not take up the widget for all that month.
 */
export interface Schedule {
  readonly startsAt: Date | null;
  readonly endsAt: Date | null;
  readonly visibleFrom: Date | null;
}

/** The hour that cannot be, of those it says: it ends after it starts, and the customers do not learn of it once it began. */
export function wrongHour({ startsAt, endsAt, visibleFrom }: Schedule): 'endsAt' | 'visibleFrom' | undefined {
  if (startsAt === null) return undefined;
  if (endsAt !== null && endsAt <= startsAt) return 'endsAt';
  return visibleFrom !== null && visibleFrom > startsAt ? 'visibleFrom' : undefined;
}

const HOURS = ['startsAt', 'endsAt', 'visibleFrom'] as const satisfies readonly (keyof Schedule)[];

export function sameSchedule(a: Schedule | null, b: Schedule | null): boolean {
  if (a === null || b === null) return a === b;
  return HOURS.every((hour) => a[hour]?.getTime() === b[hour]?.getTime());
}

export const copySchedule = (s: Schedule | null): Schedule | null => (s === null ? null : { startsAt: s.startsAt, endsAt: s.endsAt, visibleFrom: s.visibleFrom });
