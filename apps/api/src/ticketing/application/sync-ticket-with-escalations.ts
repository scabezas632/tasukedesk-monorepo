import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { StatusMove, Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { WorkflowDirectory } from './ports/workflow.directory.js';
import { escalationNoticeTaskOf } from './system-notice-task.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

/** What an escalation needs of a ticket: its product and owner team (null in triage) and where it is, a system state or the category of its status. */
export interface TicketEscalationFacts {
  readonly id: string;
  readonly productId: string | null;
  readonly ownerTeamId: string | null;
  readonly place: 'PENDING_TRIAGE' | 'DISCARDED' | StatusCategory;
}

export interface SyncTicketWithEscalationsDeps {
  readonly tickets: TicketRepository;
  readonly statuses: StatusDirectory;
  readonly workflows: WorkflowDirectory;
  readonly scheduler: Scheduler;
  readonly access: TicketAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
  /** The customer's SLA clocks (ADR-0058), which follow the moves of the escalation window. */
  readonly sla: TicketSlaKeeper;
}

/** The actor of the moves the escalations cause (ADR-0055 §5): the system, in the tenant of the escalation, never the agent who escalated. */
const SYNC_REASON = 'escalation-sync';

/**
 * What ticketing does for the escalations context (ADR-0053 §4, ADR-0055 §5 and §8), called INSIDE the unit of work of each escalation command through the
 * escalations port `EscalatedTickets`:
 *
 * - The first open escalation of a ticket opens its escalation window: the ticket moves to the status that holds the INTERNAL_REVIEW role and the ADR-0053
 *   escalation notice of that window is scheduled.
 * - The last one that closes leaves the window: to the PENDING_COMMUNICATION status when an escalation of the window was resolved, else to the REOPEN one.
 * - Opening another escalation, or closing one that is not the last, moves nothing.
 *
 * The moves are transitions of the SYSTEM (like the reopening of ADR-0035): no edge, condition or validator of the workflow, statuses found by role (golden
 * rule 5), never into SOLVED (golden rule 6). When the version the ticket runs on has no such transition the ticket moves anyway, and a warning with ids only
 * is logged after the commit. Every call SAVES the ticket, moved or not: two escalations of one ticket that open or close at once then conflict on its
 * version and the loser runs again, and a move into SOLVED, which asks for open escalations, conflicts with them as well.
 */
export class SyncTicketWithEscalations {
  constructor(private readonly deps: SyncTicketWithEscalationsDeps) {}

  /** The ticket when the actor sees it as an agent of its product, or works triage and it is in triage (ADR-0051); `None` otherwise. */
  async findFor(actor: ActorRef, ticketId: string): Promise<Option<TicketEscalationFacts>> {
    const id = canonicalUuid(ticketId);
    const found = id === undefined ? undefined : await this.deps.tickets.findById(id);
    if (found === undefined || found.isNone()) return None;
    const ticket = found.unwrap();
    const sees = isTriageTicket(ticket) ? this.deps.access.canWorkTriage(actor) : this.deps.access.viewerOf(actor, ticket).map((viewer) => viewer === 'AGENT').unwrapOr(false);
    return sees ? Some(factsOf(ticket)) : None;
  }

  async escalationOpened(change: { readonly ticketId: string; readonly windowKey: string; readonly opensWindow: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const ticket = await this.load(change.ticketId);
      const opens = change.opensWindow && ticket.productId !== null;
      if (opens) {
        const target = await this.deps.statuses.internalReviewStatusOf(ticket.productId);
        if (target.isNone()) throw new Error(`The product ${ticket.productId} has no internal review status`); // a catalog always has one: a bug of ours
        await this.move(ticket, target.unwrap(), ctx);
        ticket.openEscalationWindow(change.windowKey, systemOf(ctx));
      }
      await this.deps.sla.keep(ticket, ctx);
      const saved = await this.save(ticket);
      // Only once the ticket is saved: a conflicting write (the loser of two openings) schedules nothing, whether or not the scheduler joins the transaction.
      if (saved.isOk() && opens) await this.deps.scheduler.schedule(escalationNoticeTaskOf({ ticketId: ticket.id, windowKey: change.windowKey }, ctx.now));
      return saved;
    });
  }

  async escalationClosed(change: { readonly ticketId: string; readonly closesWindow: boolean; readonly anyResolved: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const ticket = await this.load(change.ticketId);
      if (change.closesWindow && ticket.productId !== null) {
        const target = change.anyResolved ? await this.deps.statuses.pendingCommunicationStatusOf(ticket.productId) : await this.deps.statuses.reopenStatusOf(ticket.productId);
        if (target.isNone()) throw new Error(`The product ${ticket.productId} has no status for the end of an escalation window`); // a catalog always has both
        await this.move(ticket, target.unwrap(), ctx);
        ticket.endCustomerReplyPause(); // ADR-0058 §3: the ticket left the escalated state
      }
      await this.deps.sla.keep(ticket, ctx);
      return this.save(ticket);
    });
  }

  /** The ticket of an escalation that was just found in the same unit of work: one that is not there is a fault, never an outcome. */
  private async load(ticketId: string): Promise<Ticket> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) throw new Error(`The ticket ${ticketId} of an escalation does not exist`);
    return found.unwrap();
  }

  private async move(ticket: Ticket, into: StatusMove, ctx: DomainContext): Promise<void> {
    const state = ticket.ticketState;
    const system = systemOf(ctx);
    // The products context answers a status of the catalog that is not SOLVED nor CLOSED: a refusal is a bug of ours, never an outcome.
    if (!ticket.moveForEscalations(into, system).unwrap() || state.type !== TicketStateType.PRODUCT) return;
    const productId = ticket.productId as string; // a product ticket has one
    const edge = await this.deps.workflows.transitionOf(productId, state.workflowVersion, state.statusId, into.statusId);
    if (edge.isNone()) {
      this.deps.unitOfWork.afterCommit(() => this.deps.logger.warn('ticket_moved_outside_its_workflow', { ticketId: ticket.id, productId, workflowVersion: state.workflowVersion }));
    }
  }

  private async save(ticket: Ticket): Promise<Result<void, ConcurrencyError>> {
    const saved = await this.deps.tickets.save(ticket);
    if (saved.isOk()) return Ok(undefined);
    const error = saved.unwrapErr();
    if (error instanceof ConcurrencyError) return Err(error);
    throw error; // a ticket that already exists cannot be the answer to saving an existing one: a bug of ours
  }
}

/** The same instant and correlation, another actor: the moves the escalations cause are the system's (ADR-0055 §5). */
const systemOf = (ctx: DomainContext): DomainContext => ({ ...ctx, actor: { type: 'SYSTEM', tenantId: ctx.tenantId, reason: SYNC_REASON } });

function factsOf(ticket: Ticket): TicketEscalationFacts {
  const state = ticket.ticketState;
  const place = state.type === TicketStateType.PRODUCT ? state.statusCategory : state.type === TicketStateType.DISCARDED ? 'DISCARDED' : 'PENDING_TRIAGE';
  return { id: ticket.id, productId: ticket.productId, ownerTeamId: ticket.ownerTeamId, place };
}
