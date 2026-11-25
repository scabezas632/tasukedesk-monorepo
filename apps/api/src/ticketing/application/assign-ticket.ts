import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AssigneeNotInProductError, AssignmentNotAllowedError, InvalidTicketDataError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { ProductAgentDirectory } from './ports/product-agent.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface AssignTicketCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The agent the ticket goes to (the actor's own id to take it), or `null` to leave it without an assignee (ADR-0063 §3). */
  readonly assigneeId: string | null;
  readonly correlationId?: string;
}

/**
 * Who the ticket is assigned to now: the id the agent was found by, in its canonical spelling, which is what an adapter answers (never the text it was asked with),
 * or `null` when it has nobody.
 */
export interface AssignTicketResult {
  readonly assigneeId: string | null;
  /** `false` when the ticket already had that assignee (or nobody) and nothing was written: what a bulk action reports as unchanged (ADR-0084 §4). */
  readonly changed: boolean;
}

export type AssignTicketError =
  | TicketNotFoundError
  | AssignmentNotAllowedError
  | AssigneeNotInProductError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * "Tomar / asignar ticket" (docs/04, ADR-0063 §3). Every agent with a role in the ticket's product takes it, puts it on another agent or takes it off whoever has
 * it (the policy); nobody else who reads it may. The assignee is any active agent with a role in the product: agents live in the identity context, so this asks
 * it, and only after the actor was found allowed, so that who may not assign learns nothing about who works in the product. `null` leaves the ticket without an
 * assignee and asks nobody. A CLOSED ticket is immutable. Assigning the agent it already has, or unassigning a ticket that has nobody, writes nothing.
 */
export class AssignTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly agents: ProductAgentDirectory,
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
      if (!this.access.canRead(command.actor, ticket)) return Err(new TicketNotFoundError());
      const assigneeId = command.assigneeId === null ? null : canonicalUuid(command.assigneeId);
      if (assigneeId === undefined) return Err(new InvalidTicketDataError('assigneeId'));
      if (!this.access.canAssign(command.actor, ticket)) return Err(new AssignmentNotAllowedError());
      const productId = ticket.productId as string; // an agent may assign only a ticket of a product
      // ADR-0063 §3 with ADR-0121 §4: the assignee holds at least AGENT in the product; a VIEWER is never assignable and is told apart from nobody
      if (assigneeId !== null && !(await this.agents.roleIn(assigneeId, productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false)) return Err(new AssigneeNotInProductError());

      const category = await categoryOfTicket(this.statuses, ticket);
      const changed = assigneeId === null ? ticket.unassign(category, ctx) : ticket.assign(assigneeId, category, ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok({ assigneeId, changed: false }); // already so: nothing to write, and the same answer
      const saved = await this.tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ assigneeId, changed: true });
    });
  }
}
