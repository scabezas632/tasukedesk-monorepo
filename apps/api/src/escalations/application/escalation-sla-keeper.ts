import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';
import type { Escalation } from '../domain/escalation.js';
import { calendarWithHistory, lastCalendarChangeOf } from '../domain/level-sla.js';
import type { LevelSlaPriority } from '../domain/level-sla.js';
import type { EscalationTicketDigests } from './ports/escalation-ticket-digests.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';
import { markOf } from './level-sla-notices.js';
import type { LevelSlaNotices } from './level-sla-notices.js';

export interface EscalationSlaKeeperDeps {
  readonly terms: LevelSlaTermsDirectory;
  /** Where the priority of the escalation's ticket is read (ADR-0058 §8: an escalation counts with the priority of its ticket). */
  readonly tickets: EscalationTicketDigests;
  readonly logger: AppLogger;
  /** The at-risk and breach notices of the clocks (ADR-0058 §5, §6), moved in the same unit of work as the clocks. */
  readonly notices: LevelSlaNotices;
}

/** The calendar the level clocks of a product count with: the one in force now, and before each change the one in force then (ADR-0059 §3). */
export const clockCalendarOf = (terms: LevelSlaTerms): ClockCalendar => calendarWithHistory(terms.calendar, terms.calendarHistory);

/**
 * Runs the level SLA clocks of an escalation (ADR-0058 §6) inside the unit of work of the use case that changed it, so that a clock and the change that moved
 * it are one write (the escalation's version decides between two changes). The use case calls `follow` right before it saves the escalation.
 *
 * - The clocks of every leg are brought in line with the escalation at `ctx.now` (met, paused, resumed, stopped), each with the target it started with.
 * - A current leg without clocks gets them when it reached its level while the product's SLA is on, and the escalation was OPENED while it was on (ADR-0059
 *   §1, as a ticket created before the activation gets no clock: `openedAt >= enabledAt`). A redirect starts new clocks with the targets in force at the
 *   redirect (ADR-0059 §2), for the level of the new team and the ticket's priority now.
 * - ADR-0058 §8: the clocks follow the product's SLA switch (`followLevelSlaSwitch`): while it is off they keep counting but give the queues no due key.
 * A product whose SLA cannot be read leaves the clocks as they are (the change of the escalation goes on); the next change brings them in line.
 */
export class EscalationSlaKeeper {
  constructor(private readonly deps: EscalationSlaKeeperDeps) {}

  async follow(escalation: Escalation, ctx: DomainContext): Promise<void> {
    const needsStart = escalation.isOpen && escalation.levelSla === null;
    if (!needsStart && !escalation.hasLevelSla) return;
    // Reads only: a store that cannot answer never blocks the change of the escalation. The writes below (the clocks, the notice tasks) join its unit of work.
    const read = await this.readFor(escalation, needsStart);
    if (read === undefined) return;
    const { terms, priority } = read;
    const before = markOf(escalation);
    if (escalation.hasLevelSla) escalation.keepLevelSla(clockCalendarOf(terms), ctx);
    const targets = priority === undefined ? undefined : terms.targetsFor(escalation.level, priority);
    if (priority !== undefined && targets !== undefined) escalation.startLevelSla({ priority, targets, calendar: clockCalendarOf(terms) }, ctx);
    escalation.followLevelSlaSwitch(terms.enabled);
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
  }

  /**
   * What `follow` reads: the product's SLA and, for a leg that may start its clocks, the ticket's priority. R3 review: when a read throws, the clocks stay as they
   * are and the next change (or the calendar recompute) brings them in line from the escalation's history; ids only in the log, never the error, which may echo
   * data. `undefined` when there is nothing to follow with.
   */
  private async readFor(escalation: Escalation, needsStart: boolean): Promise<{ terms: LevelSlaTerms; priority: LevelSlaPriority | undefined } | undefined> {
    try {
      const terms = await this.termsOf(escalation);
      if (terms === undefined) return undefined;
      const starts = needsStart && terms.enabled && terms.enabledAt !== null && escalation.openedAt >= terms.enabledAt;
      return { terms, priority: starts ? await this.priorityOf(escalation) : undefined };
    } catch {
      this.deps.logger.warn('escalation_sla_unavailable', { escalationId: escalation.id, productId: escalation.productId });
      return undefined;
    }
  }

  /** ADR-0059 §2: the ticket's priority changed to `priority`: the open clocks of the current leg take the targets in force now for it. `false` when nothing changed. */
  async recalculate(escalation: Escalation, priority: LevelSlaPriority, ctx: DomainContext): Promise<boolean> {
    if (!escalation.isOpen || escalation.levelSla === null) return false;
    const terms = await this.termsOf(escalation);
    const targets = terms?.targetsFor(escalation.level, priority);
    if (terms === undefined || targets === undefined) return false;
    const before = markOf(escalation);
    if (!escalation.recalculateLevelSla({ priority, targets, calendar: clockCalendarOf(terms) }, ctx)) return false;
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
    return true;
  }

  /** ADR-0059 §3: the product's calendar changed: the running clocks of the current leg count the time still to run with `terms`. `false` when none did. */
  async reschedule(escalation: Escalation, terms: LevelSlaTerms, ctx: DomainContext): Promise<boolean> {
    const changedAt = lastCalendarChangeOf(terms.calendarHistory);
    const before = markOf(escalation);
    if (changedAt === null || !escalation.rescheduleLevelSla(clockCalendarOf(terms), changedAt, ctx)) return false;
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
    return true;
  }

  /** The priority of the escalation's ticket (the first one: one in the pilot, ADR-0055 §8); `undefined` when ticketing does not answer it. */
  private async priorityOf(escalation: Escalation): Promise<LevelSlaPriority | undefined> {
    const [ticketId] = escalation.ticketIds;
    if (ticketId === undefined) return undefined;
    const digest = (await this.deps.tickets.digestsOf([ticketId])).get(ticketId);
    if (digest === undefined) this.deps.logger.warn('escalation_sla_priority_missing', { escalationId: escalation.id, ticketId });
    return digest?.priority;
  }

  private async termsOf(escalation: Escalation): Promise<LevelSlaTerms | undefined> {
    const terms = await this.deps.terms.termsOf(escalation.productId);
    if (terms.isSome()) return terms.unwrap();
    // The product of an escalation exists, so this is a broken directory. The change goes on: the clocks stay as they are until the next change.
    this.deps.logger.warn('escalation_sla_terms_missing', { escalationId: escalation.id, productId: escalation.productId });
    return undefined;
  }
}
