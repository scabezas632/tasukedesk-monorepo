import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';
import type { Escalation } from '../domain/escalation.js';
import { calendarWithHistory, lastCalendarChangeOf } from '../domain/level-sla.js';
import type { LevelSlaPriority, LevelSlaTargets } from '../domain/level-sla.js';
import type { EscalationTicketDigests } from './ports/escalation-ticket-digests.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';
import { SlaReadUnavailableError } from './ports/sla-read-unavailable.error.js';
import { markOf } from './level-sla-notices.js';
import type { LevelSlaNotices } from './level-sla-notices.js';

export interface EscalationSlaKeeperDeps {
  readonly terms: LevelSlaTermsDirectory;
  /**
   * Where the priority and the company of the escalation's tickets are read (ADR-0058 §8: an escalation counts with the priority of its ticket; ADR-0060 §4: with
   * the policy of its company; ADR-0066 §3: of the governing one among its linked tickets).
   */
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
 *   §1, as a ticket created before the activation gets no clock: `openedAt >= enabledAt`), with the policy of the ticket's company then (ADR-0060 §4). A
 *   redirect starts new clocks with the targets in force at the redirect (ADR-0059 §2), for the level of the new team, the priority and the policy of the
 *   company of the ticket that governs now (ADR-0066 §3).
 * - ADR-0136: a leg starts without the time to take when its team does not measure it, and the take of the current leg follows the switch of its team on
 *   every touch (`followTakeSwitch`), its notices with it.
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
    // ADR-0136 §2: a leg starts at a team that does not measure the take with the time to resolve alone, and never gets the take later.
    if (priority !== undefined && targets !== undefined) escalation.startLevelSla({ policyId: terms.policyId, priority, targets, calendar: clockCalendarOf(terms), measureTake: terms.measuresTakeAt(escalation.teamId) }, ctx);
    // ADR-0136 §3: the take of a leg nobody took follows the switch of its team, whatever touched it; the clocks are kept again with the change.
    if (escalation.followTakeSwitch(terms.measuresTakeAt(escalation.teamId))) escalation.keepLevelSla(clockCalendarOf(terms), ctx);
    escalation.followLevelSlaSwitch(terms.enabled);
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
  }

  /**
   * What `follow` reads: the product's SLA and, for a leg that may start its clocks, the priority and the policy of the governing ticket (ADR-0066 §3). R3
   * review: when a store or transport cannot answer (the adapters throw `SlaReadUnavailableError`, an allow-list), the clocks stay as they are and the next
   * change (or the calendar recompute) brings them in line from the escalation's history; ids only in the log, never the error, which may echo data. Any other
   * error is a bug and surfaces. `undefined` when there is nothing to follow with.
   */
  private async readFor(escalation: Escalation, needsStart: boolean): Promise<{ terms: LevelSlaTerms; priority: LevelSlaPriority | undefined } | undefined> {
    try {
      const terms = await this.termsOf(escalation, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
      if (terms === undefined) return undefined;
      const starts = needsStart && terms.enabled && terms.enabledAt !== null && escalation.openedAt >= terms.enabledAt;
      const governing = starts ? await this.governingOf(escalation) : undefined;
      // ADR-0060 §4, ADR-0066 §3: the clocks of the leg start with the priority and the policy of the ticket that governs then.
      return governing === undefined ? { terms, priority: undefined } : governing;
    } catch (error) {
      if (!(error instanceof SlaReadUnavailableError)) throw error; // R3 review: only the adapters' typed failure degrades; anything else is a bug and surfaces
      this.unavailable(escalation);
      return undefined;
    }
  }

  /**
   * ADR-0059 §2, ADR-0060 §5, ADR-0066 §3: the priority or the company of a linked ticket changed, or a ticket was linked or unlinked: the open clocks of the
   * current leg take the targets in force now for the governing ticket (its priority, the policy its company has now), keeping their elapsed time; a smaller
   * target already exceeded is due at the change. The facts are read again from ticketing, so a late or repeated event never applies an older priority or
   * company. `false` when nothing changed (the same priority and policy: a redelivered event), or when ticketing cannot answer any linked ticket: the clocks
   * stay as they are (logged with ids only), never retargeted to the default policy of a company it could not read.
   */
  async retarget(escalation: Escalation, ctx: DomainContext): Promise<boolean> {
    if (!escalation.isOpen || escalation.levelSla === null) return false;
    const governing = await this.governingOf(escalation);
    if (governing === undefined) return false;
    const { terms, priority, targets } = governing;
    const before = markOf(escalation);
    if (!escalation.recalculateLevelSla({ policyId: terms.policyId, priority, targets, calendar: clockCalendarOf(terms) }, ctx)) return false;
    await this.deps.notices.follow(escalation, before, clockCalendarOf(terms));
    return true;
  }

  /**
   * ADR-0066 §3: a ticket was linked to the escalation or unlinked from it, in the unit of work of that change: its clocks follow the ticket that governs now
   * (unlinking the governing one may lengthen the targets), then the escalation as every change does (`follow`). A store that cannot answer never blocks the
   * link: the clocks stay as they are until the next change.
   */
  async followLinkedTickets(escalation: Escalation, ctx: DomainContext): Promise<void> {
    try {
      await this.retarget(escalation, ctx);
    } catch (error) {
      if (!(error instanceof SlaReadUnavailableError)) throw error;
      this.unavailable(escalation);
    }
    await this.follow(escalation, ctx);
  }

  /**
   * ADR-0136 §3: the background walk found the take of the current leg not following the switch of its team (`terms`, the product's): it is suspended or resumed,
   * the clocks kept again and the notices moved with it. `false` when nothing changed (idempotent: a leg that follows already is not answered by the store again).
   */
  async followTake(escalation: Escalation, terms: LevelSlaTerms, ctx: DomainContext): Promise<boolean> {
    const before = markOf(escalation);
    if (!escalation.followTakeSwitch(terms.measuresTakeAt(escalation.teamId))) return false;
    escalation.keepLevelSla(clockCalendarOf(terms), ctx);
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

  /** R3 review: the company of the ticket's snapshot now, for the escalations of the ticket to keep; `undefined` when ticketing does not answer the ticket. */
  async companyOfTicket(ticketId: string): Promise<string | null | undefined> {
    return (await this.deps.tickets.slaFactsOf(ticketId))?.companyId;
  }

  /**
   * ADR-0066 §3: the ticket that governs the escalation's level clocks: among its linked tickets (in one read), the one whose priority and company policy give
   * the shortest resolve target for the current level; on a tie the origin, then the one linked first (the order of `ticketIds`). A ticket ticketing does not
   * answer is left out and logged with ids only. `undefined` when none can be counted with, or the product's SLA cannot be read.
   */
  private async governingOf(escalation: Escalation): Promise<{ terms: LevelSlaTerms; priority: LevelSlaPriority; targets: LevelSlaTargets } | undefined> {
    const facts = await this.deps.tickets.slaFactsOfMany(escalation.ticketIds);
    const policies = new Map<string | null, LevelSlaTerms | undefined>();
    let governing: { terms: LevelSlaTerms; priority: LevelSlaPriority; targets: LevelSlaTargets } | undefined;
    for (const ticketId of escalation.ticketIds) {
      const found = facts.get(ticketId);
      if (found === undefined) {
        this.deps.logger.warn('escalation_sla_priority_missing', { escalationId: escalation.id, ticketId });
        continue;
      }
      if (!policies.has(found.companyId)) policies.set(found.companyId, await this.termsOf(escalation, found.companyId));
      const terms = policies.get(found.companyId);
      if (terms === undefined) return undefined; // a broken directory: the clocks stay as they are
      const targets = terms.targetsFor(escalation.level, found.priority);
      if (targets !== undefined && (governing === undefined || targets.resolveMinutes < governing.targets.resolveMinutes)) governing = { terms, priority: found.priority, targets };
    }
    return governing;
  }

  private unavailable(escalation: Escalation): void {
    this.deps.logger.warn('escalation_sla_unavailable', { escalationId: escalation.id, productId: escalation.productId });
  }

  private async termsOf(escalation: Escalation, companyId: string | null): Promise<LevelSlaTerms | undefined> {
    const terms = await this.deps.terms.termsOf(escalation.productId, companyId);
    if (terms.isSome()) return terms.unwrap();
    // The product of an escalation exists, so this is a broken directory. The change goes on: the clocks stay as they are until the next change.
    this.deps.logger.warn('escalation_sla_terms_missing', { escalationId: escalation.id, productId: escalation.productId });
    return undefined;
  }
}
