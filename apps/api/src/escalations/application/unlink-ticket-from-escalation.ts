import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { EscalationFrozenError } from '../domain/escalation.errors.js';
import type { InvalidEscalationDataError, TicketNotUnlinkableError } from '../domain/escalation.errors.js';
import { closeWindowOf } from './escalation-actions.js';
import type { EscalationDeps } from './escalation-deps.js';
import { loadTicketLink } from './link-ticket-to-escalation.js';
import type { EscalationTicketLinkAccessError, EscalationTicketLinkChange, EscalationTicketLinkCommand } from './link-ticket-to-escalation.js';

export type UnlinkTicketFromEscalationError = EscalationTicketLinkAccessError | TicketNotUnlinkableError | InvalidEscalationDataError | ConcurrencyError;

/**
 * "Desvincular ticket de una derivación" (ADR-0066 §5): corrects a link made by mistake. The same people as a link (`loadTicketLink`), on an open escalation;
 * the origin ticket is never unlinked (`TICKET_NOT_UNLINKABLE`, `ORIGIN`), and a ticket that is not linked answers success with no event and no write.
 *
 * For the unlinked ticket it is as if this escalation closed without being resolved, in the same unit of work: with no other open escalation it leaves its
 * window to the status with the REOPEN role (PENDING_COMMUNICATION when another escalation of that window was resolved), otherwise it stays (`closeWindowOf`).
 * An ADR-0053 notice still in its grace wait is not sent: the closed window decides it when it runs. The level clocks follow the ticket that governs now,
 * which may lengthen them (ADR-0066 §3).
 */
export class UnlinkTicketFromEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(command: EscalationTicketLinkCommand): Promise<Result<EscalationTicketLinkChange & { readonly unlinked: boolean }, UnlinkTicketFromEscalationError>> {
    const { escalations, unitOfWork, contexts, levelSla } = this.deps;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return unitOfWork.run(async (): Promise<Result<EscalationTicketLinkChange & { readonly unlinked: boolean }, UnlinkTicketFromEscalationError>> => {
      const loaded = await loadTicketLink(this.deps, command);
      if (loaded.isErr()) return loaded;
      const { escalation, ticket } = loaded.unwrap();
      if (ticket.frozen === true) return Err(new EscalationFrozenError()); // ADR-0191 §5
      const windowKey = escalation.windowKeyOf(ticket.id);
      const unlinked = escalation.unlinkTicket(ticket.id, ctx);
      if (unlinked.isErr()) return unlinked;
      const answer = { escalationId: escalation.id, ticketId: ticket.id, unlinked: unlinked.unwrap() };
      if (!answer.unlinked) return Ok(answer);
      await levelSla.followLinkedTickets(escalation, ctx);
      const saved = await escalations.save(escalation);
      if (saved.isErr()) return saved;
      const synced = await closeWindowOf(this.deps, ticket.id, windowKey, ctx);
      if (synced.isErr()) return synced;
      return Ok(answer);
    });
  }
}
