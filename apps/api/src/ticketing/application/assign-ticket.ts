import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AssigneeNotInTeamError, AssignmentNotAllowedError, InvalidTicketDataError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TeamDirectory } from './ports/team.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface AssignTicketCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The agent the ticket goes to: the actor's own id to take it. */
  readonly assigneeId: string;
  readonly correlationId?: string;
}

/** Who the ticket is assigned to now: the id the agent was found by, in its canonical spelling, which is what an adapter answers (never the text it was asked with). */
export interface AssignTicketResult {
  readonly assigneeId: string;
}

export type AssignTicketError =
  | TicketNotFoundError
  | AssignmentNotAllowedError
  | AssigneeNotInTeamError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * "Tomar / asignar ticket" (docs/04). The members of the owner team take a ticket; putting it on another agent, or taking it from
 * one, is a reassignment and needs `SUPERVISOR` (the policy). The assignee always belongs to the ticket's `ownerTeamId` (docs/03,
 * ADR-0025): the team is another aggregate, so this asks the products context, and only after the actor was found allowed, so that
 * who may not assign learns nothing about who is in the team. A role in the product is not membership. A CLOSED ticket is immutable.
 * Assigning the agent it already has writes nothing.
 */
export class AssignTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly teams: TeamDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AssignTicketCommand): Promise<Result<AssignTicketResult, AssignTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<AssignTicketResult, AssignTicketError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      const viewer = this.access.viewerOf(command.actor, ticket);
      if (viewer.isNone()) return Err(new TicketNotFoundError());
      const assigneeId = canonicalUuid(command.assigneeId);
      if (assigneeId === undefined) return Err(new InvalidTicketDataError('assigneeId'));
      if (!this.access.canAssign(command.actor, ticket, assigneeId)) return Err(new AssignmentNotAllowedError());
      if (!(await this.teams.hasMember(ticket.ownerTeamId as string, assigneeId))) return Err(new AssigneeNotInTeamError());

      const assigned = ticket.assign(assigneeId, await categoryOfTicket(this.statuses, ticket), ctx);
      if (assigned.isErr()) return assigned;
      if (ticket.peekEvents().length === 0) return Ok({ assigneeId }); // already the assignee: nothing to write, and the same answer
      const saved = await this.tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ assigneeId });
    });
  }
}
