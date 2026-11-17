import type { TicketStatusMark, TicketStatusMarkKind } from './ports/ticket-status-fact.store.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';

/** A stretch of time a ticket spent in one state, derived from its marks. */
export interface StatusInterval {
  readonly kind: TicketStatusMarkKind;
  readonly productId: string | null;
  readonly statusId: string | null;
  readonly statusCategory: StatusCategory | null;
  readonly enteredAt: Date;
  /** Null while the interval runs and for a terminal one that nothing ended (an open `CLOSED` status, a discard never restored). */
  readonly exitedAt: Date | null;
  /** Whole seconds; null for any `CLOSED` interval and for a discard that nothing ended: their time is never measured. */
  readonly seconds: number | null;
}

/** A stretch of time that counts in a total: a status of a product with a category, other than `CLOSED`. An open one ends at `now`. */
export interface MeasuredInterval {
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly start: Date;
  readonly end: Date;
}

const isClosed = (mark: TicketStatusMark): boolean => mark.kind === 'STATUS' && mark.statusCategory === StatusCategory.CLOSED;

/** `CLOSED` and a discard end the ticket's measured time (decision 11): a reopen or a restore starts it again from that mark. */
const endsMeasuring = (mark: TicketStatusMark): boolean => isClosed(mark) || mark.kind === 'DISCARDED';

const byVersion = (marks: readonly TicketStatusMark[]): TicketStatusMark[] => [...marks].sort((a, b) => a.version - b.version);

/** The marks that count: in version order, and none after a `MOVED` discard, which no later mark undoes. */
const effectiveMarks = (marks: readonly TicketStatusMark[]): TicketStatusMark[] => {
  const ordered = byVersion(marks);
  const final = ordered.findIndex((mark) => mark.final);
  return final === -1 ? ordered : ordered.slice(0, final + 1);
};

const wholeSeconds = (from: Date, to: Date): number => Math.floor((to.getTime() - from.getTime()) / 1000);

/**
 * ADR-0114 §1: the intervals of a ticket from its marks. Marks are ordered by version, never by instant or arrival, so any delivery order gives the same
 * intervals; each opens an interval that the next one closes at `max(next.at, at)` (a clock that went back lasts zero, never negative). A missing version widens
 * the previous interval until it arrives. The last interval runs until `now`, except a terminal one: `CLOSED`, or a discard, has no end and no duration while it
 * is the last mark. A `CLOSED` interval ended by a reopen shows when it ended and still has no duration; `TRIAGE` and `DISCARDED` are shown, never summed.
 */
export const statusIntervalsOf = (marks: readonly TicketStatusMark[], now: Date): StatusInterval[] =>
  effectiveMarks(marks).map((mark, index, ordered) => {
    const next = ordered[index + 1];
    const exitedAt = next === undefined ? null : new Date(Math.max(next.at.getTime(), mark.at.getTime()));
    const unmeasured = isClosed(mark) || (mark.kind === 'DISCARDED' && exitedAt === null);
    return {
      kind: mark.kind,
      productId: mark.productId,
      statusId: mark.statusId,
      statusCategory: mark.statusCategory,
      enteredAt: mark.at,
      exitedAt,
      seconds: unmeasured ? null : wholeSeconds(mark.at, exitedAt ?? new Date(Math.max(now.getTime(), mark.at.getTime()))),
    };
  });

/**
 * The only intervals any total sums (ADR-0114 §4): a status of the product with a known category that is not `CLOSED`. Triage, discards, `CLOSED` and a status whose
 * category could not be resolved are shown in the ticket view, never counted. An open interval ends at `now` (never before it started).
 */
export const measuredIntervals = (intervals: readonly StatusInterval[], productId: string, now: Date): MeasuredInterval[] => {
  const measured: MeasuredInterval[] = [];
  for (const interval of intervals) {
    if (interval.kind !== 'STATUS' || interval.productId !== productId || interval.statusId === null) continue;
    if (interval.statusCategory === null || interval.statusCategory === StatusCategory.CLOSED) continue;
    measured.push({
      statusId: interval.statusId,
      statusCategory: interval.statusCategory,
      start: interval.enteredAt,
      end: interval.exitedAt ?? new Date(Math.max(now.getTime(), interval.enteredAt.getTime())),
    });
  }
  return measured;
};

/**
 * The two instants the report index stores (ADR-0114 §4), the same ones the stores derive from the marks: where the first product status began, and where the
 * measured time ended (the last mark is `CLOSED` or a discard; a reopen or a restore makes the last mark another one, so measuring runs again).
 */
export const measuredBoundsOf = (marks: readonly TicketStatusMark[]): { measuredFrom: Date | null; measuredUntil: Date | null } => {
  const ordered = effectiveMarks(marks);
  const first = ordered.find((mark) => mark.kind === 'STATUS' && mark.productId !== null);
  const last = ordered.at(-1);
  return { measuredFrom: first?.at ?? null, measuredUntil: last !== undefined && endsMeasuring(last) ? last.at : null };
};
