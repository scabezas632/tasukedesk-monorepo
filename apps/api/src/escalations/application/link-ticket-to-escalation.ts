import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { Escalation } from '../domain/escalation.js';
import {
  EscalatedTicketNotFoundError,
  EscalationActionNotAllowedError,
  EscalationFrozenError,
  EscalationNotFoundError,
  EscalationTransitionNotAllowedError,
  TicketNotLinkableError,
} from '../domain/escalation.errors.js';
import type { EscalationLimitReachedError, InvalidEscalationDataError } from '../domain/escalation.errors.js';
import { notEscalatableReasonOf } from './escalate-ticket.js';
import type { EscalationDeps } from './escalation-deps.js';
import type { EscalatedTicket } from './ports/escalated-tickets.js';

/** A link or an unlink of a ticket and an escalation (ADR-0066): an identified actor (golden rule 3), both by the ids the caller typed. */
export interface EscalationTicketLinkCommand {
  readonly actor: ActorRef;
  readonly escalationId: string;
  readonly ticketId: string;
  readonly correlationId?: string;
}

/** What a link or an unlink answers: `linked` / `unlinked` is `false` when it changed nothing (idempotent). */
export interface EscalationTicketLinkChange {
  readonly escalationId: string;
  readonly ticketId: string;
}

/** The refusals a link and an unlink share, before any rule of their own. */
export type EscalationTicketLinkAccessError = EscalationNotFoundError | EscalationFrozenError | EscalatedTicketNotFoundError | EscalationActionNotAllowedError | EscalationTransitionNotAllowedError;

export type LinkTicketToEscalationError =
  | EscalationTicketLinkAccessError
  | TicketNotLinkableError
  | EscalationLimitReachedError
  | InvalidEscalationDataError
  | ConcurrencyError;

/**
 * ADR-0066 §1, §2, §5: who may link a ticket to an escalation or unlink it, in this order so that nobody learns what they may not (as `EscalateTicket`):
 * whoever may not read the escalation is told it does not exist, whoever does not see the ticket is told it does not exist, whoever sees both and is not a
 * member of the help desk that owns the ticket (and escalated: the same team, ADR-0025) gets a 403; a closed escalation keeps its history (409). Runs inside
 * the unit of work of the caller.
 */
export async function loadTicketLink(
  deps: EscalationDeps,
  command: EscalationTicketLinkCommand,
): Promise<Result<{ readonly escalation: Escalation; readonly ticket: EscalatedTicket }, EscalationTicketLinkAccessError>> {
  const { escalations, tickets, policy } = deps;
  const id = canonicalUuid(command.escalationId);
  const found = id === undefined ? undefined : await escalations.findById(id);
  if (found === undefined || found.isNone()) return Err(new EscalationNotFoundError());
  const escalation = found.unwrap();
  const parties = { productId: escalation.productId, ownerTeamId: escalation.ownerTeamId, teamId: escalation.teamId, takerId: escalation.holderId };
  if (!policy.canRead(command.actor, parties)) return Err(new EscalationNotFoundError());
  const seen = await tickets.findFor(command.actor, command.ticketId);
  if (seen.isNone()) return Err(new EscalatedTicketNotFoundError());
  const ticket = seen.unwrap();
  const ownsTicket = ticket.productId === null || ticket.ownerTeamId === null || policy.isHelpDesk(command.actor, { productId: ticket.productId, ownerTeamId: ticket.ownerTeamId });
  if (!policy.isHelpDesk(command.actor, parties) || !ownsTicket) return Err(new EscalationActionNotAllowedError());
  if (await tickets.isFrozen(escalation.originTicketId)) return Err(new EscalationFrozenError()); // ADR-0191 §5
  if (!escalation.isOpen) return Err(new EscalationTransitionNotAllowedError(escalation.state));
  return Ok({ escalation, ticket });
}

/**
 * "Vincular ticket a una derivación" (ADR-0066): the help desk that owns a ticket links it to an open escalation of the same product, and for that ticket it
 * is the same as escalating it there (ADR-0055 §5), in ONE unit of work:
 *
 * - The access rules of `loadTicketLink`; then a ticket linked already answers success with no event and no write (idempotent), before any rule of the ticket.
 * - The ticket takes escalations (not in triage, discarded, SOLVED or CLOSED) and is of the escalation's product and owner team: `TICKET_NOT_LINKABLE` with
 *   the reason. At most `MAX_TICKETS` tickets (`ESCALATION_LIMIT_REACHED`).
 * - The link joins the window of the ticket's open escalations, or opens one keyed by this escalation: the ticket then moves to the status with the
 *   INTERNAL_REVIEW role and the ADR-0053 notice of that window is scheduled (at most one per window).
 * - The link keeps the ids of the ticket's customer, and the level clocks follow the ticket that governs now (ADR-0066 §3).
 */
export class LinkTicketToEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(command: EscalationTicketLinkCommand): Promise<Result<EscalationTicketLinkChange & { readonly linked: boolean }, LinkTicketToEscalationError>> {
    const { escalations, tickets, unitOfWork, contexts, ticketDigests, levelSla } = this.deps;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<EscalationTicketLinkChange & { readonly linked: boolean }, LinkTicketToEscalationError>> => {
      const loaded = await loadTicketLink(this.deps, command);
      if (loaded.isErr()) return loaded;
      const { escalation, ticket } = loaded.unwrap();
      const answer = (linked: boolean) => ({ escalationId: escalation.id, ticketId: ticket.id, linked });
      if (escalation.windowKeyOf(ticket.id) !== undefined) return Ok(answer(false));
      const refusal = notEscalatableReasonOf(ticket);
      if (refusal !== undefined) return Err(new TicketNotLinkableError(refusal));
      if (ticket.productId !== escalation.productId || ticket.ownerTeamId !== escalation.ownerTeamId) return Err(new TicketNotLinkableError('OTHER_PRODUCT'));

      const open = (await escalations.findByTicket(ticket.id)).filter((other) => other.isOpen);
      const joined = open[0]?.windowKeyOf(ticket.id);
      const windowKey = joined ?? escalation.id;
      const customer = await ticketDigests.customerOf(ticket.id); // R3 review: for the history of the customer, ids only
      const linked = escalation.linkTicket({ ticketId: ticket.id, windowKey, customer }, ctx);
      if (linked.isErr()) return linked;
      await levelSla.followLinkedTickets(escalation, ctx);
      const saved = await escalations.save(escalation);
      if (saved.isErr()) return saved;
      const synced = await tickets.escalationOpened({ ticketId: ticket.id, windowKey, opensWindow: joined === undefined }, ctx);
      if (synced.isErr()) return synced;
      return Ok(answer(true));
    });
  }
}
