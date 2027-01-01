import type { Clock } from '../../shared/kernel/clock.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import { liveClockOf } from '../domain/level-sla.js';
import { SlaStanding, standingOf } from '../../shared/kernel/sla-clock.js';
import { clockCalendarOf } from './escalation-sla-keeper.js';
import { noticeInstantOf } from './level-sla-notices.js';
import type { LevelSlaNoticePayload } from './level-sla-notices.js';
import type { EscalatedTickets } from './ports/escalated-tickets.js';
import type { LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';

/**
 * What a level SLA notice task does when it runs:
 * - `NOTIFY`: the instant came; who took the current leg is told or, while nobody did, the SUPERVISORs (and above) of its team (ADR-0058 §6), which the
 *   notifications context reads with the same lookup as for the customer clocks;
 * - `LATER`: the clock moved its instant ahead since the task was scheduled (a running task cannot be cancelled): run again then;
 * - `STALE`: there is nothing to tell any more (the escalation closed, the leg ended, the clock was met, paused or is already breached for an at-risk notice, the
 *   data of the ticket it was opened from are frozen: ADR-0191 §5, the product's SLA is off now: no badge and no notice, ADR-0058 §8, or the take clock is missing or suspended: ADR-0136 §4, a notice already scheduled is not sent).
 */
export type LevelSlaNoticeDecision =
  | {
      readonly kind: 'NOTIFY';
      readonly productId: string;
      readonly ticketIds: readonly string[];
      readonly takerId: string | null;
      /** The team of the current leg and its level: what the fact of the notice names (ADR-0074 §5). */
      readonly teamId: string;
      readonly level: number;
      /** The due stretch of the notice (`LevelSlaRounds`): told once per stretch. */
      readonly round: number;
      /** When the clock is (or was) due: the live clock's due instant, also for an at-risk notice, which is told before it. The notice keeps it for the direct message (ADR-0140 §4). */
      readonly dueAt: Date;
    }
  | { readonly kind: 'LATER'; readonly runAt: Date }
  | { readonly kind: 'STALE' };

export interface CheckLevelSlaNoticeDeps {
  readonly escalations: EscalationRepository;
  readonly terms: LevelSlaTermsDirectory;
  readonly tickets: Pick<EscalatedTickets, 'isFrozen'>;
  readonly clock: Clock;
}

const STALE: LevelSlaNoticeDecision = { kind: 'STALE' };

/**
 * The stale check of a level SLA notice (ADR-0058 §5, §6): the escalation is read again when the task runs, so a notice of a clock that moved, paused, stopped
 * or was met in between tells nobody. Read only: the notices themselves are recorded by the notifications context, one per recipient and source key.
 */
export class CheckLevelSlaNotice {
  constructor(private readonly deps: CheckLevelSlaNoticeDeps) {}

  async execute(notice: LevelSlaNoticePayload): Promise<LevelSlaNoticeDecision> {
    const id = canonicalUuid(notice.escalationId);
    const found = id === undefined ? undefined : await this.deps.escalations.findById(id);
    if (found === undefined || found.isNone()) return STALE;
    const escalation = found.unwrap();
    const sla = escalation.levelSla;
    if (!escalation.isOpen || escalation.legIndex !== notice.leg || sla === null) return STALE;
    if (await this.deps.tickets.isFrozen(escalation.originTicketId)) return STALE;
    const terms = await this.deps.terms.termsOf(escalation.productId, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
    // The product of an escalation exists: a directory that cannot read it is a fault, and the task is retried.
    if (terms.isNone()) throw new Error(`The SLA of the product of the escalation ${escalation.id} cannot be read`);
    if (!terms.unwrap().enabled) return STALE;
    // ADR-0136 §3: the live switch of the team rules before the background task has suspended the clock: a take notice of a team that does not measure it is not sent.
    if (notice.clock === 'TAKE' && !terms.unwrap().measuresTakeAt(escalation.teamId)) return STALE;
    const calendar = clockCalendarOf(terms.unwrap());
    const now = this.deps.clock.now();
    const instant = noticeInstantOf(sla, notice.clock, notice.kind, calendar);
    const live = liveClockOf(sla, notice.clock);
    if (instant === null || live === null || live.dueAt === null) return STALE; // a running clock always has its due instant
    if (instant > now) return { kind: 'LATER', runAt: instant };
    // An at-risk notice that runs once its target is already breached has nothing left to warn of: the breach notice tells it.
    if (notice.kind === 'AT_RISK' && standingOf(live, now, calendar) === SlaStanding.BREACHED) return STALE;
    return {
      kind: 'NOTIFY',
      productId: escalation.productId,
      ticketIds: escalation.ticketIds,
      takerId: escalation.holderId,
      teamId: escalation.teamId,
      level: escalation.level,
      round: sla.rounds[notice.clock][notice.kind],
      dueAt: live.dueAt,
    };
  }
}
