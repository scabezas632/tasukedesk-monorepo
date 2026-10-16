import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';
import type { Escalation } from '../domain/escalation.js';
import { calendarWithHistory, lastCalendarChangeOf } from '../domain/level-sla.js';
import type { LevelSlaPriority } from '../domain/level-sla.js';
import type { EscalationTicketDigests, EscalationTicketSlaFacts } from './ports/escalation-ticket-digests.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';
import { markOf } from './level-sla-notices.js';
import type { LevelSlaNotices } from './level-sla-notices.js';

export interface EscalationSlaKeeperDeps {
  readonly terms: LevelSlaTermsDirectory;
  /**
   * Where the priority and the company of the escalation's ticket are read (ADR-0058 §8: an escalation counts with the priority of its ticket; ADR-0060 §4: with
   * the policy of its company).
   */
  readonly tickets: EscalationTicketDigests;
  readonly logger: AppLogger;
  /** The at-risk and breach notices of the clocks (ADR-0058 §5, §6), moved in the same unit of work as the clocks. */
  readonly notices: LevelSlaNotices;
}

/**
 * B6: the errors the language raises for a bug (a wrong type, an unknown name, a value out of range, bad syntax), never for a store or a directory that
 * cannot answer. A read that throws one of them is a bug of ours: hiding it as an unavailable read would leave clocks unstarted with no trace of the cause.
 */
export const isProgrammingError = (error: unknown): boolean =>
  error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError || error instanceof SyntaxError || error instanceof EvalError || error instanceof URIError;

/** The calendar the level clocks of a product count with: the one in force now, and before each change the one in force then (ADR-0059 §3). */
export const clockCalendarOf = (terms: LevelSlaTerms): ClockCalendar => calendarWithHistory(terms.calendar, terms.calendarHistory);

/**
 * Runs the level SLA clocks of an escalation (ADR-0058 §6) inside the unit of work of the use case that changed it, so that a clock and the change that moved
 * it are one write (the escalation's version decides between two changes). The use case calls `follow` right before it saves the escalation.
 *
 * - The clocks of every leg are brought in line with the escalation at `ctx.now` (met, paused, resumed, stopped), each with the target it started with.
 * - A current leg without clocks gets them when it reached its level while the product's SLA is on, and the escalation was OPENED while it was on (ADR-0059
 *   §1, as a ticket created before the activation gets no clock: `openedAt >= enabledAt`), with the policy of the ticket's company then (ADR-0060 §4). A
 *   redirect starts new clocks with the targets in force at the redirect (ADR-0059 §2), for the level of the new team, the ticket's priority and the policy of
 *   its company now.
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
    if (priority !== undefined && targets !== undefined) escalation.startLevelSla({ policyId: terms.policyId, priority, targets, calendar: clockCalendarOf(terms) }, ctx);
    escalation.followLevelSlaSwitch(terms.enabled);
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
  }

  /**
   * What `follow` reads: the product's SLA and, for a leg that may start its clocks, the ticket's priority. R3 review: when a read fails (a store or directory
   * that cannot answer), the clocks stay as they are and the next change (or the calendar recompute) brings them in line from the escalation's history; ids
   * only in the log, never the error, which may echo data. B6: a programming error (`isProgrammingError`) is not such a failure and surfaces. `undefined` when
   * there is nothing to follow with.
   */
  private async readFor(escalation: Escalation, needsStart: boolean): Promise<{ terms: LevelSlaTerms; priority: LevelSlaPriority | undefined } | undefined> {
    try {
      const terms = await this.termsOf(escalation, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
      if (terms === undefined) return undefined;
      const starts = needsStart && terms.enabled && terms.enabledAt !== null && escalation.openedAt >= terms.enabledAt;
      const facts = starts ? await this.factsOf(escalation) : undefined;
      if (facts === undefined) return { terms, priority: undefined };
      // ADR-0060 §4: the clocks of the leg start with the policy of the ticket's company.
      const ofCompany = facts.companyId === null ? terms : await this.termsOf(escalation, facts.companyId);
      return ofCompany === undefined ? undefined : { terms: ofCompany, priority: facts.priority };
    } catch (error) {
      if (isProgrammingError(error)) throw error; // B6: a bug of ours is never an unavailable store
      this.deps.logger.warn('escalation_sla_unavailable', { escalationId: escalation.id, productId: escalation.productId });
      return undefined;
    }
  }

  /**
   * ADR-0059 §2: the ticket's priority changed to `priority`: the open clocks of the current leg take the targets in force now for it, of the policy the ticket's
   * company has now (ADR-0060). `false` when nothing changed, or when ticketing cannot answer the ticket's company: the clocks stay as they are (logged with
   * ids only), never retargeted to the default policy of a company it could not read.
   */
  async recalculate(escalation: Escalation, priority: LevelSlaPriority, ctx: DomainContext): Promise<boolean> {
    if (!escalation.isOpen || escalation.levelSla === null) return false;
    const facts = await this.factsOf(escalation);
    if (facts === undefined) return false;
    return this.retarget(escalation, priority, facts.companyId, ctx);
  }

  /**
   * ADR-0060 §5: the company of the escalation's ticket changed: the open clocks of the current leg take the policy of the company it has now (the default one
   * without company), for its level and the ticket's priority, keeping their elapsed time. `false` when nothing changed (the same policy and priority: a
   * redelivered event), or the ticket cannot be read.
   */
  async retargetForCompany(escalation: Escalation, ctx: DomainContext): Promise<boolean> {
    if (!escalation.isOpen || escalation.levelSla === null) return false;
    const facts = await this.factsOf(escalation);
    if (facts === undefined) return false;
    return this.retarget(escalation, facts.priority, facts.companyId, ctx);
  }

  private async retarget(escalation: Escalation, priority: LevelSlaPriority, companyId: string | null, ctx: DomainContext): Promise<boolean> {
    const terms = await this.termsOf(escalation, companyId);
    const targets = terms?.targetsFor(escalation.level, priority);
    if (terms === undefined || targets === undefined) return false;
    const before = markOf(escalation);
    if (!escalation.recalculateLevelSla({ policyId: terms.policyId, priority, targets, calendar: clockCalendarOf(terms) }, ctx)) return false;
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

  /** The priority and the company of the escalation's ticket (the first one: one in the pilot, ADR-0055 §8); `undefined` when ticketing does not answer them. */
  private async factsOf(escalation: Escalation): Promise<EscalationTicketSlaFacts | undefined> {
    const [ticketId] = escalation.ticketIds;
    if (ticketId === undefined) return undefined;
    const facts = await this.deps.tickets.slaFactsOf(ticketId);
    if (facts === undefined) this.deps.logger.warn('escalation_sla_priority_missing', { escalationId: escalation.id, ticketId });
    return facts;
  }

  private async termsOf(escalation: Escalation, companyId: string | null): Promise<LevelSlaTerms | undefined> {
    const terms = await this.deps.terms.termsOf(escalation.productId, companyId);
    if (terms.isSome()) return terms.unwrap();
    // The product of an escalation exists, so this is a broken directory. The change goes on: the clocks stay as they are until the next change.
    this.deps.logger.warn('escalation_sla_terms_missing', { escalationId: escalation.id, productId: escalation.productId });
    return undefined;
  }
}
