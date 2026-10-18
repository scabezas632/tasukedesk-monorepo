import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Option } from '../../shared/kernel/result.js';
import type { Ticket } from '../domain/ticket.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import type { TicketAccessPolicy, TicketReader } from './ticket-access.policy.js';

/**
 * Who reads the ticket (the rule of `GetTicket`): whoever `viewerOf` lets work it; else a member of a team an escalation of the ticket passed through
 * (ADR-0055 §6), asked only then; else any agent with a role in its product (ADR-0063 §1). Without `escalatedTeams`, nobody reads it through an escalation.
 */
export async function readerOfTicket(access: TicketAccessPolicy, escalatedTeams: EscalatedTeamsReader | undefined, actor: ActorRef, ticket: Ticket): Promise<Option<TicketReader>> {
  const viewer = access.viewerOf(actor, ticket);
  if (viewer.isSome() || !access.canRead(actor, ticket)) return viewer;
  return access.readerOf(actor, ticket, escalatedTeams === undefined ? [] : await escalatedTeams.teamsOf(ticket.id));
}
