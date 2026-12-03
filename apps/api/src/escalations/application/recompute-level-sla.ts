import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Escalation } from '../domain/escalation.js';
import type { EscalationRepository } from '../domain/escalation.repository.js';
import { lastCalendarChangeOf } from '../domain/level-sla.js';
import type { EscalationSlaKeeper } from './escalation-sla-keeper.js';
import type { LevelSlaTerms, LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';

/** Attempts per escalation when another write of it wins in between (an agent moved it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;

/**
 * One system change of one escalation in its own unit of work, loaded again on a conflict; a conflict past the last attempt is thrown, so the caller's task or
 * event runs again (what is done stays done). `change` answers whether it changed the escalation; nothing is saved when it did not.
 */
async function changeEscalation(
  deps: { readonly escalations: EscalationRepository; readonly unitOfWork: UnitOfWork; readonly contexts: DomainContextFactory },
  tenantId: TenantId,
  reason: string,
  escalationId: string,
  change: (escalation: Escalation, ctx: DomainContext) => Promise<boolean>,
): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    const ctx = deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason } });
    const outcome = await deps.unitOfWork.run(async (): Promise<Result<boolean, ConcurrencyError>> => {
      const found = await deps.escalations.findById(escalationId);
      if (found.isNone()) return Ok(false);
      const escalation = found.unwrap();
      if (!(await change(escalation, ctx))) return Ok(false);
      const saved = await deps.escalations.save(escalation);
      return saved.isOk() ? Ok(true) : Err(saved.unwrapErr());
    });
    if (outcome.isOk()) return outcome.unwrap();
    if (attempt >= MAX_ATTEMPTS) throw outcome.unwrapErr();
  }
}

export interface RecalculateEscalationLevelSlaCommand {
  readonly tenantId: TenantId;
  /** The ticket whose priority changed. Its priority now is read again (ADR-0066 §3: the event's may belong to a ticket that does not govern). */
  readonly ticketId: string;
}

export interface RecalculateEscalationLevelSlaDeps {
  readonly escalations: EscalationRepository;
  readonly keeper: EscalationSlaKeeper;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * ADR-0059 §2 (exception) and ADR-0058 §8: the priority of a ticket changed, so the level clocks of its OPEN escalations take the targets in force now for the
 * priority of their governing ticket (ADR-0066 §3: the strictest of their linked tickets, read again from ticketing), keeping the time they counted. Run by the
 * consumer of `ticketing.ticket-priority-changed`, after the change committed. Each escalation is its own unit of work. Idempotent: clocks that already have
 * the priority and the policy do not change.
 */
export class RecalculateEscalationLevelSla {
  constructor(private readonly deps: RecalculateEscalationLevelSlaDeps) {}

  async execute(command: RecalculateEscalationLevelSlaCommand): Promise<{ recalculated: number }> {
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return { recalculated: 0 };
    const open = (await this.deps.escalations.findByTicket(ticketId)).filter((escalation) => escalation.isOpen && escalation.levelSla !== null);
    let recalculated = 0;
    for (const { id } of open) {
      const changed = await changeEscalation(this.deps, command.tenantId, 'escalation-sla-priority', id, (escalation, ctx) => this.deps.keeper.retarget(escalation, ctx));
      if (changed) recalculated += 1;
    }
    return { recalculated };
  }
}

export interface RetargetEscalationLevelSlaForCompanyCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
}

/**
 * ADR-0060 §5: the company of a ticket changed (ADR-0041), so the level clocks of the current leg of its OPEN escalations take the policy of the company the
 * ticket has NOW (read from ticketing, so a late or repeated event never applies an older company), for its level and the ticket's priority, keeping the time
 * they counted. Run by the consumer of `ticketing.ticket-company-changed`, after the change committed. Each escalation is its own unit of work. Idempotent:
 * clocks that already have that policy and priority do not change.
 */
export class RetargetEscalationLevelSlaForCompany {
  constructor(private readonly deps: RecalculateEscalationLevelSlaDeps) {}

  async execute(command: RetargetEscalationLevelSlaForCompanyCommand): Promise<{ retargeted: number }> {
    const ticketId = canonicalUuid(command.ticketId);
    if (ticketId === undefined) return { retargeted: 0 };
    // R3 review: every escalation of the ticket, open or closed, keeps the company the ticket has NOW (read, like the policy, so a late event never applies an
    // older one) for the history of the company; `undefined` when ticketing cannot answer the ticket: the escalations keep theirs.
    const companyId = await this.deps.keeper.companyOfTicket(ticketId);
    let retargeted = 0;
    for (const { id } of await this.deps.escalations.findByTicket(ticketId)) {
      let clocks = false;
      await changeEscalation(this.deps, command.tenantId, 'escalation-sla-company', id, async (escalation, ctx) => {
        const followed = companyId !== undefined && escalation.followTicketCompany(ticketId, companyId);
        clocks = await this.deps.keeper.retarget(escalation, ctx);
        return followed || clocks;
      });
      if (clocks) retargeted += 1;
    }
    return { retargeted };
  }
}

export interface RecomputeLevelSlaDueInstantsCommand {
  readonly tenantId: TenantId;
  readonly productId: string;
}

export interface RecomputeLevelSlaDueInstantsDeps {
  readonly escalations: EscalationRepository;
  readonly terms: LevelSlaTermsDirectory;
  readonly keeper: EscalationSlaKeeper;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** How many escalations are read at a time; 100 by default. */
  readonly pageSize?: number;
}

const PAGE_SIZE = 100;
/** A calendar changed again while this ran: it starts over with the newest change, a few times at most (the next task covers the rest). */
const MAX_ROUNDS = 3;

/**
 * ADR-0058 §8: first, every open escalation of the product whose level clocks do not follow its SLA switch yet follows it (`followLevelSlaSwitch`: while the
 * SLA is off the clocks give the queues no due key), so turning the SLA off or on rewrites the order of the queues for the escalations nobody touches.
 *
 * Then (ADR-0136 §3) the take of the current leg of every open escalation follows the take switch of its team.
 *
 * ADR-0059 §3 for the level clocks (ADR-0058 §6): after a change of a product's calendar, every level clock of its open escalations that has been running since
 * before the change counts the time still to run with the new calendar from now; the time it counted is kept. Run by the scheduler task
 * `escalations.recompute-level-sla-due` (one per product at a time), which `products.sla-configured` schedules, the same way ticketing recomputes its clocks.
 *
 * Idempotent: a rebased clock runs since after the change, so the store no longer answers its escalation. Each escalation is its own unit of work; one that
 * cannot be rebased (gone, closed, or not matching any more) is passed by and logged, never read again in the pass. When the calendar changed again while it
 * ran, it starts over with the newest change; `complete` is false when it was still changing after the last round.
 */
export class RecomputeLevelSlaDueInstants {
  constructor(private readonly deps: RecomputeLevelSlaDueInstantsDeps) {}

  async execute(command: RecomputeLevelSlaDueInstantsCommand): Promise<{ rescheduled: number; complete: boolean }> {
    let rescheduled = await this.switchAll(command);
    rescheduled += await this.switchTakeAll(command);
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const terms = await this.termsWithChange(command.productId);
      if (terms === undefined) return { rescheduled, complete: true };
      rescheduled += await this.rescheduleAll(command, terms);
      const now = await this.termsWithChange(command.productId);
      if (now !== undefined && lastCalendarChangeOf(now.calendarHistory)?.getTime() === lastCalendarChangeOf(terms.calendarHistory)?.getTime()) return { rescheduled, complete: true };
    }
    return { rescheduled, complete: false };
  }

  /** Idempotent: an escalation that follows the switch already is not answered by the store again. The switch moves no clock, so no notice moves. */
  private async switchAll(command: RecomputeLevelSlaDueInstantsCommand): Promise<number> {
    const found = await this.deps.terms.termsOf(command.productId, null); // the calendar and the switch: every policy shares them (ADR-0060 §2)
    if (found.isNone()) return 0;
    const { enabled } = found.unwrap();
    let switched = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.escalations.findIdsWithLevelSlaSwitchPending(command.productId, enabled, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return switched;
      for (const id of ids) {
        const changed = await changeEscalation(this.deps, command.tenantId, 'sla-switch', id, (escalation) => Promise.resolve(escalation.followLevelSlaSwitch(enabled)));
        if (changed) switched += 1;
      }
      after = ids.at(-1);
    }
  }

  /**
   * ADR-0136 §3: a team stopped measuring the time to take, or measures it again, so the take of the current leg of every open escalation of the product that
   * does not follow the switch of its team yet is suspended or resumed (`EscalationSlaKeeper.followTake`), with its notices. Independent of the whole-SLA
   * switch, which it never touches: with the product's SLA off nothing is applied (it is when the SLA is turned on, which runs this walk again). Idempotent and
   * paged like it; a leg that started without a take clock, a taken one and an ended one are never visited.
   */
  private async switchTakeAll(command: RecomputeLevelSlaDueInstantsCommand): Promise<number> {
    const found = await this.deps.terms.termsOf(command.productId, null); // the switch of a team is the product's: every policy shares it
    if (found.isNone() || !found.unwrap().enabled) return 0;
    const terms = found.unwrap();
    let switched = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.escalations.findIdsWithTakeSwitchPending(command.productId, terms.unmeasuredTakeTeamIds, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return switched;
      for (const id of ids) {
        if (await changeEscalation(this.deps, command.tenantId, 'take-switch', id, (escalation, ctx) => this.deps.keeper.followTake(escalation, terms, ctx))) switched += 1;
      }
      after = ids.at(-1);
    }
  }

  private async termsWithChange(productId: string): Promise<LevelSlaTerms | undefined> {
    const found = await this.deps.terms.termsOf(productId, null);
    return found.isSome() && lastCalendarChangeOf(found.unwrap().calendarHistory) !== null ? found.unwrap() : undefined;
  }

  private async rescheduleAll(command: RecomputeLevelSlaDueInstantsCommand, terms: LevelSlaTerms): Promise<number> {
    const changedAt = lastCalendarChangeOf(terms.calendarHistory) as Date; // termsWithChange answers only terms with one
    let rescheduled = 0;
    let after: string | undefined;
    for (;;) {
      const ids = await this.deps.escalations.findIdsWithLevelSlaRunningSince(command.productId, changedAt, this.deps.pageSize ?? PAGE_SIZE, after);
      if (ids.length === 0) return rescheduled;
      for (const id of ids) {
        const changed = await changeEscalation(this.deps, command.tenantId, 'sla-calendar-change', id, (escalation, ctx) => this.deps.keeper.reschedule(escalation, terms, ctx));
        if (changed) rescheduled += 1;
        else this.deps.logger.warn('level_sla_recompute_escalation_skipped', { escalationId: id, productId: command.productId });
      }
      after = ids.at(-1);
    }
  }
}
