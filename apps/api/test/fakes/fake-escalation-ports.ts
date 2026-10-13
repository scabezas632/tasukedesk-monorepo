import type { EscalatedTicket, EscalatedTickets } from '../../src/escalations/application/ports/escalated-tickets.js';
import type { EscalationTeam, EscalationTeamDirectory } from '../../src/escalations/application/ports/escalation-team.directory.js';
import { hasAtLeast, roleIn } from '../../src/shared/kernel/actor-ref.js';
import type { ActorRef } from '../../src/shared/kernel/actor-ref.js';
import type { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainContext } from '../../src/shared/kernel/domain-context.js';
import { None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';

/** Tickets set by the test, seen with ticketing's rule (a role in the product and the owner team, or SUPERVISOR and above); triage ones by any agent with a team. Records every sync. */
export class FakeEscalatedTickets implements EscalatedTickets {
  private readonly tickets = new Map<string, EscalatedTicket>();
  readonly opened: Array<{ ticketId: string; windowKey: string; opensWindow: boolean; actor: ActorRef['type'] }> = [];
  readonly closed: Array<{ ticketId: string; closesWindow: boolean; anyResolved: boolean }> = [];

  put(ticket: EscalatedTicket): void {
    this.tickets.set(ticket.id, ticket);
  }

  findFor(actor: ActorRef, ticketId: string): Promise<Option<EscalatedTicket>> {
    const ticket = this.tickets.get(canonicalUuid(ticketId) ?? '');
    if (ticket === undefined || actor.type !== 'AGENT') return Promise.resolve(None);
    if (ticket.productId === null || ticket.ownerTeamId === null) return Promise.resolve(actor.teamIds.length > 0 ? Some(ticket) : None);
    const role = roleIn(actor, ticket.productId);
    const sees = role.isSome() && (hasAtLeast(role.unwrap(), 'SUPERVISOR') || actor.teamIds.includes(ticket.ownerTeamId));
    return Promise.resolve(sees ? Some(ticket) : None);
  }

  escalationOpened(change: { ticketId: string; windowKey: string; opensWindow: boolean }, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    this.opened.push({ ...change, actor: ctx.actor.type });
    return Promise.resolve(Ok(undefined));
  }

  escalationClosed(change: { ticketId: string; closesWindow: boolean; anyResolved: boolean }): Promise<Result<void, ConcurrencyError>> {
    this.closed.push({ ...change });
    return Promise.resolve(Ok(undefined));
  }
}

/** Teams set by the test. */
export class FakeEscalationTeamDirectory implements EscalationTeamDirectory {
  private readonly teams = new Map<string, EscalationTeam>();

  put(team: EscalationTeam): void {
    this.teams.set(team.id, team);
  }

  find(teamId: string): Promise<Option<EscalationTeam>> {
    const team = this.teams.get(canonicalUuid(teamId) ?? '');
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}
