import type { AppLogger } from '../../shared/application/app-logger.js';
import { walkDeactivatedAgentWork } from '../../shared/application/deactivated-agent-work.js';
import type { DeactivatedAgentWalkDeps, DeactivatedAgentWorkCommand, DeactivatedAgentWorkRunner, DeactivatedAgentWorkTypes } from '../../shared/application/deactivated-agent-work.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AssignedTicketPosition, TicketRepository } from '../domain/ticket.repository.js';
import type { ProductAgentDirectory } from './ports/product-agent.directory.js';

/** ADR-0065 §3: the scheduler task (and its follow-up) that unassigns a deactivated agent's tickets, one per agent at a time. */
export const UNASSIGN_DEACTIVATED_AGENT_TASKS: DeactivatedAgentWorkTypes = Object.freeze({
  task: 'ticketing.unassign-deactivated-agent',
  followUp: 'ticketing.unassign-deactivated-agent-follow-up',
});

export interface UnassignDeactivatedAgentTicketsDeps extends DeactivatedAgentWalkDeps {
  readonly tickets: TicketRepository;
  /** Asked of identity: the role the agent holds in a ticket's product now. A deactivated agent holds none; one reactivated before the work ran holds theirs. */
  readonly agents: ProductAgentDirectory;
  readonly logger: AppLogger;
}

/**
 * ADR-0065 §1 (ADR-0017 «Alta y baja»): after `identity.agent-deactivated`, every ticket assigned to the agent that is neither CLOSED nor discarded is left
 * without an assignee (`Ticket.unassign`, `ticketing.ticket-unassigned`), as the system (reason `agent-deactivated`) and caused by the deactivation event. Run
 * by the scheduler task `ticketing.unassign-deactivated-agent`.
 *
 * Each ticket is its own unit of work, so a page never holds a lock on many tickets; one that another write changed in between is loaded again. It decides from
 * the CURRENT state, ticket by ticket, like the products context when it takes the agent out of its teams: a ticket no longer theirs is passed by, and so is one
 * of a product where the agent holds at least AGENT again (reactivated before this ran). Scoped to one product (ADR-0121 §4: the agent was downgraded to
 * VIEWER there, by `identity.product-role-changed`), only that product's tickets are examined, with the reason `product-role-changed`. Idempotent: an unassigned ticket is not answered by the store again.
 */
export class UnassignDeactivatedAgentTickets implements DeactivatedAgentWorkRunner {
  constructor(private readonly deps: UnassignDeactivatedAgentTicketsDeps) {}

  /** `complete` is false when it stopped at its page budget with tickets still to read: the task runs again rather than report a success it did not reach. */
  async execute(command: DeactivatedAgentWorkCommand): Promise<{ unassigned: number; complete: boolean }> {
    const { done: unassigned, complete } = await walkDeactivatedAgentWork(this.deps, command, {
      page: (limit, after: AssignedTicketPosition | undefined) => this.deps.tickets.findPositionsAssignedTo(command.agentId, limit, after),
      step: (position, ctx) => this.unassignOne(command, position.id, ctx),
    });
    if (!complete) this.deps.logger.info('deactivated_agent_unassignment_continues', { agentId: command.agentId, unassigned });
    return { unassigned, complete };
  }

  private async unassignOne(command: DeactivatedAgentWorkCommand, ticketId: string, ctx: DomainContext): Promise<Result<boolean, ConcurrencyError>> {
    const found = await this.deps.tickets.findById(ticketId);
    if (found.isNone()) return Ok(false);
    const ticket = found.unwrap();
    const state = ticket.ticketState;
    if (ticket.assigneeId !== command.agentId || ticket.productId === null || state.type !== 'PRODUCT') return Ok(false); // no longer theirs, or no longer open
    if (command.productId !== undefined && ticket.productId !== command.productId) return Ok(false); // scoped to another product (a downgrade there)
    // Entitled to it again: at least AGENT in the ticket's product (ADR-0121 §4, a VIEWER is never assignable).
    if ((await this.deps.agents.roleIn(command.agentId, ticket.productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false)) return Ok(false);
    if (ticket.unassign(state.statusCategory, ctx).isErr()) return Ok(false); // CLOSED since the read: immutable, nothing to do
    const saved = await this.deps.tickets.save(ticket);
    if (saved.isOk()) return Ok(true);
    const error = saved.unwrapErr();
    if (error instanceof ConcurrencyError) return Err(error);
    throw error; // saving an existing ticket cannot hit a key of intake: a bug of ours
  }
}
