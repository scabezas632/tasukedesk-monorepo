import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import { systemOf } from './escalation-window.js';
import type { EscalationWindow } from './escalation-window.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

/** What an escalation needs of a ticket: its product and owner team (null in triage) and where it is, a system state or the category of its status. */
export interface TicketEscalationFacts {
  readonly id: string;
  readonly productId: string | null;
  readonly ownerTeamId: string | null;
  readonly place: 'PENDING_TRIAGE' | 'DISCARDED' | StatusCategory;
  /** ADR-0191 §5: the data of its person are frozen, so nobody acts on it nor on what was escalated from it. */
  readonly frozen: boolean;
}

export interface SyncTicketWithEscalationsDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly unitOfWork: UnitOfWork;
  /** The one computation of the escalation window, which the dependencies of the ticket share (ADR-0125 §2). */
  readonly window: EscalationWindow;
}

/**
 * What ticketing does for the escalations context (ADR-0053 §4, ADR-0055 §5 and §8), called INSIDE the unit of work of each escalation command through the
 * escalations port `EscalatedTickets`:
 *
 * - The first open escalation of a ticket opens its escalation window: the ticket moves to the status that holds the INTERNAL_REVIEW role and the window is
 *   announced (`ticketing.escalation-window-opened`). The ADR-0053 escalation notice is no longer scheduled here: the product's pre-created rule «Aviso al
 *   derivar» runs on that event (ADR-0085 §9).
 * - The last one that closes leaves the window: to the PENDING_COMMUNICATION status when an escalation of the window was resolved, else to the REOPEN one.
 * - Opening another escalation, or closing one that is not the last, moves nothing.
 *
 * ADR-0125 §2: the dependencies the ticket opened (internal requests, ADR-0110) are items of the same window (`EscalationWindow`), so an open dependency keeps
 * the ticket in the window when its last escalation closes, and an escalation resolved counts when the last dependency closes. The announcement stays the
 * escalations' (ADR-0053 §4): it marks the first open ESCALATION, whatever the dependencies.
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

  /** ADR-0191 §5: whether the ticket an escalation was opened from is frozen. */
  async isFrozen(ticketId: string): Promise<boolean> {
    return (await this.deps.tickets.findById(ticketId)).map((ticket) => ticket.frozen).unwrapOr(false);
  }

  async escalationOpened(change: { readonly ticketId: string; readonly windowKey: string; readonly opensWindow: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const ticket = await this.load(change.ticketId);
      await this.deps.window.follow(ticket, { openEscalations: true, opened: change.opensWindow ? 'ESCALATION' : null, closed: null }, ctx);
      if (change.opensWindow) ticket.openEscalationWindow(change.windowKey, systemOf(ctx));
      return this.save(ticket);
    });
  }

  async escalationClosed(change: { readonly ticketId: string; readonly closesWindow: boolean; readonly anyResolved: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, ConcurrencyError>> => {
      const ticket = await this.load(change.ticketId);
      await this.deps.window.follow(ticket, { openEscalations: !change.closesWindow, opened: null, closed: { resolved: change.anyResolved } }, ctx);
      return this.save(ticket);
    });
  }

  /** The ticket of an escalation that was just found in the same unit of work: one that is not there is a fault, never an outcome. */
  private async load(ticketId: string): Promise<Ticket> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) throw new Error(`The ticket ${ticketId} of an escalation does not exist`);
    return found.unwrap();
  }

  private async save(ticket: Ticket): Promise<Result<void, ConcurrencyError>> {
    const saved = await this.deps.tickets.save(ticket);
    if (saved.isOk()) return Ok(undefined);
    const error = saved.unwrapErr();
    if (error instanceof ConcurrencyError) return Err(error);
    throw error; // a ticket that already exists cannot be the answer to saving an existing one: a bug of ours
  }
}

function factsOf(ticket: Ticket): TicketEscalationFacts {
  const state = ticket.ticketState;
  const place = state.type === TicketStateType.PRODUCT ? state.statusCategory : state.type === TicketStateType.DISCARDED ? 'DISCARDED' : 'PENDING_TRIAGE';
  return { id: ticket.id, productId: ticket.productId, ownerTeamId: ticket.ownerTeamId, place, frozen: ticket.frozen };
}
