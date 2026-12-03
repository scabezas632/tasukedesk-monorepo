import type { Scheduler } from '../../shared/application/scheduler.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { DomainEvent } from '../../shared/kernel/domain-event.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { atRiskFrom, SlaClockState } from '../../shared/kernel/sla-clock.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';
import type { Escalation } from '../domain/escalation.js';
import { liveClockOf, LEVEL_CLOCKS } from '../domain/level-sla.js';
import type { LegSlaSnapshot, LevelClock } from '../domain/level-sla.js';

/** ADR-0058 §5, §6: the scheduler task that tells who must hear that a level target of an escalation is at risk or breached. */
export const LEVEL_SLA_NOTICE_TASK = 'escalations.level-sla-notice';

export const LevelSlaNoticeKind = {
  AT_RISK: 'AT_RISK',
  BREACHED: 'BREACHED',
} as const;
export type LevelSlaNoticeKind = (typeof LevelSlaNoticeKind)[keyof typeof LevelSlaNoticeKind];
export const LEVEL_SLA_NOTICE_KINDS: readonly LevelSlaNoticeKind[] = Object.freeze(Object.values(LevelSlaNoticeKind));

/** What a notice task carries: ids and closed words only (golden rule 7). `leg` tells the clocks of one leg from those of a later one. */
export interface LevelSlaNoticePayload {
  readonly escalationId: string;
  readonly leg: number;
  readonly clock: LevelClock;
  readonly kind: LevelSlaNoticeKind;
}

/** The outbox fact of a notice that told whom it tells (ADR-0074 §5): it changes no aggregate, so it is recorded through `EventRecorder`. */
const LEVEL_SLA_NOTICE_EVENT: Readonly<Record<LevelSlaNoticeKind, string>> = { AT_RISK: 'escalations.level-sla-at-risk', BREACHED: 'escalations.level-sla-breached' };

/** What the fact of a told notice names: the escalation, its tickets, the team and level of the current leg, and the clock. Ids and closed words only. */
export interface LevelSlaNoticeFacts {
  readonly productId: string;
  readonly ticketIds: readonly string[];
  readonly teamId: string;
  readonly level: number;
}

export const levelSlaNoticeEventOf = (notice: LevelSlaNoticePayload, facts: LevelSlaNoticeFacts, ctx: DomainContext): DomainEvent =>
  eventOf(
    LEVEL_SLA_NOTICE_EVENT[notice.kind],
    { type: 'Escalation', id: notice.escalationId, productId: facts.productId },
    { escalationId: notice.escalationId, productId: facts.productId, ticketIds: [...facts.ticketIds], teamId: facts.teamId, level: facts.level, clock: notice.clock },
    ctx,
  );

/** One task per escalation, leg, clock and kind at a time (ADR-0058 §5: one notice per target and kind). */
export const levelSlaNoticeKeyOf = (notice: LevelSlaNoticePayload): string => `${LEVEL_SLA_NOTICE_TASK}:${notice.escalationId}:${notice.leg}:${notice.clock}:${notice.kind}`;

/**
 * When the notice of `kind` of a clock is due: the at-risk one when less than a quarter of the target is left (`atRiskFrom`), and only while it is not breached;
 * the breach one at the due instant (the breach instant once breached: it runs at once, and the store keeps one notice per recipient). `null` for a clock
 * that does not run (paused, stopped, met): it has nothing to tell until it runs again. `null` too for a take the leg does not have or has suspended
 * (ADR-0136 §4): such a clock tells nobody; the time to resolve is always told.
 */
export function noticeInstantOf(sla: LegSlaSnapshot, clock: LevelClock, kind: LevelSlaNoticeKind, calendar: ClockCalendar): Date | null {
  const target = liveClockOf(sla, clock);
  if (target === null || target.state !== SlaClockState.RUNNING) return null;
  if (kind === LevelSlaNoticeKind.BREACHED) return target.dueAt;
  return target.breachedAt === null ? atRiskFrom(target, calendar) : null;
}

/** The level clocks of every leg of an escalation, as they were before a change: what `LevelSlaNotices.follow` compares with. */
export type LevelSlaMark = readonly (LegSlaSnapshot | null)[];

export const markOf = (escalation: Escalation): LevelSlaMark => escalation.toSnapshot().legs.map((leg) => leg.sla);

const same = (a: LegSlaSnapshot | null | undefined, b: LegSlaSnapshot | null | undefined): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Keeps the at-risk and breach notices of the level clocks in the scheduler (ADR-0058 §5, §6), in the unit of work of the change that moved the clocks: when the
 * clocks of the current leg changed, every notice of the leg is cancelled and scheduled again for its new instant, or left cancelled when its clock does not run
 * (met, paused, stopped); when a redirect ended a leg, the notices of that leg are cancelled. A task that runs anyway checks the escalation again (stale check).
 */
export class LevelSlaNotices {
  constructor(private readonly scheduler: Scheduler) {}

  async follow(escalation: Escalation, before: LevelSlaMark, calendar: ClockCalendar): Promise<void> {
    const after = markOf(escalation);
    const current = after.length - 1;
    for (let leg = 0; leg < current; leg += 1) if (!same(before[leg], after[leg])) await this.cancelLeg(escalation.id, leg); // a leg that ended
    const sla = after[current] ?? null;
    if (same(before[current], sla)) return;
    for (const clock of LEVEL_CLOCKS) {
      for (const kind of LEVEL_SLA_NOTICE_KINDS) {
        const notice = { escalationId: escalation.id, leg: current, clock, kind };
        const key = levelSlaNoticeKeyOf(notice);
        await this.scheduler.cancelByKey(key);
        const runAt = sla === null ? null : noticeInstantOf(sla, clock, kind, calendar);
        if (runAt !== null) await this.scheduler.schedule({ type: LEVEL_SLA_NOTICE_TASK, payload: { ...notice }, runAt, dedupeKey: key });
      }
    }
  }

  private async cancelLeg(escalationId: string, leg: number): Promise<void> {
    for (const clock of LEVEL_CLOCKS) for (const kind of LEVEL_SLA_NOTICE_KINDS) await this.scheduler.cancelByKey(levelSlaNoticeKeyOf({ escalationId, leg, clock, kind }));
  }
}
