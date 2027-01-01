import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { Escalation } from '../domain/escalation.js';
import { EscalatedTicketNotFoundError, EscalationActionNotAllowedError, InvalidEscalationTargetError, TicketNotEscalatableError } from '../domain/escalation.errors.js';
import type { InvalidEscalationDataError, TicketNotEscalatableReason } from '../domain/escalation.errors.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import type { EscalationDeps } from './escalation-deps.js';
import { linkRelatedTicketsTaskOf } from './link-related-tickets.js';
import type { EscalatedTicket } from './ports/escalated-tickets.js';
import type { RelatedTicketsReader } from './ports/related-tickets.reader.js';

/** ADR-0076 §2: what escalating needs to have the related tickets of the ticket linked after it (`LinkRelatedTickets`). */
export interface EscalationRelatedLinks {
  readonly reader: RelatedTicketsReader;
  readonly scheduler: Pick<Scheduler, 'schedule'>;
}

export interface EscalateTicketCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The team to escalate to: of the ticket's product, level 2 or more. */
  readonly teamId: string;
  readonly reason: string;
  readonly summary: string;
  readonly correlationId?: string;
}

export type EscalateTicketError =
  | EscalatedTicketNotFoundError
  | TicketNotEscalatableError
  | EscalationActionNotAllowedError
  | InvalidEscalationTargetError
  | InvalidEscalationDataError
  | ConcurrencyError;

/**
 * Where a ticket must not be escalated from, and why (ADR-0055 §8; SOLVED: golden rule 6, reopen it first; CLOSED: immutable). The same places refuse a link
 * to an escalation (ADR-0066 §2). `undefined` when it takes escalations.
 */
export function notEscalatableReasonOf(ticket: EscalatedTicket): TicketNotEscalatableReason | undefined {
  if (ticket.frozen === true) return 'FROZEN';
  switch (ticket.place) {
    case 'PENDING_TRIAGE':
    case 'DISCARDED':
    case 'SOLVED':
    case 'CLOSED':
      return ticket.place;
    default:
      return undefined;
  }
}

/**
 * "Derivar" (docs/04, ADR-0003, ADR-0025, ADR-0055 §1 and §8): a member of the help desk that owns the ticket opens an escalation to a team of level 2 or more
 * of the same product, with a reason and a summary. In this order, so that nobody learns what they may not:
 *
 * 1. Whoever does not see the ticket is told it does not exist.
 * 2. A ticket in triage, discarded, SOLVED or CLOSED takes no escalation (a domain error, whoever asks).
 * 3. Only the members of its owner team escalate it.
 * 4. The target team exists, is of the product and of level 2 or more.
 *
 * The escalation and the ticket's synchronization are ONE unit of work: the first open escalation of the ticket opens its window (the ticket moves to the status
 * with the INTERNAL_REVIEW role and the ADR-0053 notice is scheduled); a later one joins that window and moves nothing (ADR-0055 §5). When the ticket has
 * related tickets (ADR-0076 §2), the same unit of work schedules their link to the new escalation, as the agent who escalated: one task per escalation, ids
 * only, which links them one ticket at a time.
 */
export class EscalateTicket {
  constructor(
    private readonly deps: EscalationDeps,
    private readonly related: EscalationRelatedLinks,
  ) {}

  async execute(command: EscalateTicketCommand): Promise<Result<{ readonly escalationId: string }, EscalateTicketError>> {
    const { escalations, tickets, teams, policy, unitOfWork, contexts } = this.deps;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<{ readonly escalationId: string }, EscalateTicketError>> => {
      const found = await tickets.findFor(command.actor, command.ticketId);
      if (found.isNone()) return Err(new EscalatedTicketNotFoundError());
      const ticket = found.unwrap();
      const refusal = notEscalatableReasonOf(ticket);
      if (refusal !== undefined) return Err(new TicketNotEscalatableError(refusal));
      const { productId, ownerTeamId } = ticket;
      if (productId === null || ownerTeamId === null) return Err(new TicketNotEscalatableError('PENDING_TRIAGE')); // only triage has none
      if (!policy.isHelpDesk(command.actor, { productId, ownerTeamId })) return Err(new EscalationActionNotAllowedError());

      const teamId = canonicalUuid(command.teamId);
      const team = teamId === undefined ? undefined : await teams.find(teamId);
      if (team === undefined || team.isNone()) return Err(new InvalidEscalationTargetError('NOT_FOUND'));

      const open = (await escalations.findByTicket(ticket.id)).filter((escalation) => escalation.isOpen);
      const windowKey = open[0]?.windowKeyOf(ticket.id) ?? null;
      const customer = await this.deps.ticketDigests.customerOf(ticket.id); // R3 review: for the history of the customer, ids only
      const opened = Escalation.open({ productId, ownerTeamId, ticketId: ticket.id, windowKey, target: team.unwrap(), reason: command.reason, summary: command.summary, customer }, ctx);
      if (opened.isErr()) return opened;
      const escalation = opened.unwrap();
      await this.deps.levelSla.follow(escalation, ctx);
      const saved = await escalations.save(escalation);
      if (saved.isErr()) return saved;
      const synced = await tickets.escalationOpened({ ticketId: ticket.id, windowKey: windowKey ?? escalation.id, opensWindow: windowKey === null }, ctx);
      if (synced.isErr()) return synced;
      if (command.actor.type === 'AGENT' && (await this.related.reader.relatedTicketIdsOf(ticket.id)).length > 0) {
        await this.related.scheduler.schedule(linkRelatedTicketsTaskOf({ escalationId: escalation.id, ticketId: ticket.id, agentId: command.actor.agentId }, ctx.now));
      }
      return Ok({ escalationId: escalation.id });
    });
  }
}
