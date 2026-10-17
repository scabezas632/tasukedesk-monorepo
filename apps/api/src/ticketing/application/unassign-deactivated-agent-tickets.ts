import type { AppLogger } from '../../shared/application/app-logger.js';
import type { DeactivatedAgentWorkCommand, DeactivatedAgentWorkRunner, DeactivatedAgentWorkTypes } from '../../shared/application/deactivated-agent-work.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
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

export interface UnassignDeactivatedAgentTicketsDeps {
  readonly tickets: TicketRepository;
  /** Asked of identity: the role the agent holds in a ticket's product now. A deactivated agent holds none; one reactivated before the work ran holds theirs. */
  readonly agents: ProductAgentDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** How many tickets are read at a time; 100 by default. */
  readonly pageSize?: number;
  /** How many pages one run reads before it hands over to the next run of the task; 20 by default. */
  readonly maxPages?: number;
}

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
/** Attempts per ticket when another write of it wins in between (an agent moved it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
const REASON = 'agent-deactivated';

type Outcome = 'UNASSIGNED' | 'PASSED_BY';

/**
 * ADR-0065 §1 (ADR-0017 «Alta y baja»): after `identity.agent-deactivated`, every ticket assigned to the agent that is neither CLOSED nor discarded is left
 * without an assignee (`Ticket.unassign`, `ticketing.ticket-unassigned`), as the system (reason `agent-deactivated`) and caused by the deactivation event. Run
 * by the scheduler task `ticketing.unassign-deactivated-agent`.
 *
 * Each ticket is its own unit of work, so a page never holds a lock on many tickets; one that another write changed in between is loaded again. It decides from
 * the CURRENT state, ticket by ticket, like the products context when it takes the agent out of its teams: a ticket no longer theirs is passed by, and so is one
 * of a product where the agent holds a role again (reactivated before this ran). Idempotent: an unassigned ticket is not answered by the store again.
 */
export class UnassignDeactivatedAgentTickets implements DeactivatedAgentWorkRunner {
  constructor(private readonly deps: UnassignDeactivatedAgentTicketsDeps) {}

  /** `complete` is false when it stopped at its page budget with tickets still to read: the task runs again rather than report a success it did not reach. */
  async execute(command: DeactivatedAgentWorkCommand): Promise<{ unassigned: number; complete: boolean }> {
    const pageSize = this.deps.pageSize ?? PAGE_SIZE;
    let unassigned = 0;
    let after: AssignedTicketPosition | undefined;
    for (let page = 0; page < (this.deps.maxPages ?? MAX_PAGES); page += 1) {
      const positions = await this.deps.tickets.findPositionsAssignedTo(command.agentId, pageSize, after);
      for (const position of positions) if ((await this.unassignOne(command, position.id)) === 'UNASSIGNED') unassigned += 1;
      if (positions.length < pageSize) return { unassigned, complete: true };
      after = positions.at(-1);
    }
    const more = await this.deps.tickets.findPositionsAssignedTo(command.agentId, 1, after);
    if (more.length > 0) this.deps.logger.info('deactivated_agent_unassignment_continues', { agentId: command.agentId, unassigned });
    return { unassigned, complete: more.length === 0 };
  }

  private async unassignOne(command: DeactivatedAgentWorkCommand, ticketId: string): Promise<Outcome> {
    for (let attempt = 1; ; attempt += 1) {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: REASON }, correlationId: command.correlationId, causationId: command.causationId });
      const outcome = await this.deps.unitOfWork.run(async (): Promise<Result<Outcome, ConcurrencyError>> => {
        const found = await this.deps.tickets.findById(ticketId);
        if (found.isNone()) return Ok('PASSED_BY');
        const ticket = found.unwrap();
        const state = ticket.ticketState;
        if (ticket.assigneeId !== command.agentId || ticket.productId === null || state.type !== 'PRODUCT') return Ok('PASSED_BY'); // no longer theirs, or no longer open
        if ((await this.deps.agents.roleIn(command.agentId, ticket.productId)).isSome()) return Ok('PASSED_BY'); // entitled to it again
        const done = ticket.unassign(state.statusCategory, ctx);
        if (done.isErr()) return Ok('PASSED_BY'); // CLOSED since the read: immutable, nothing to do
        const saved = await this.deps.tickets.save(ticket);
        if (saved.isOk()) return Ok('UNASSIGNED');
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error);
        throw error; // saving an existing ticket cannot hit a key of intake: a bug of ours
      });
      // A conflict past the last attempt is thrown: the scheduler runs the task again, and what is done stays done.
      if (outcome.isOk()) return outcome.unwrap();
      if (attempt >= MAX_ATTEMPTS) throw outcome.unwrapErr();
    }
  }
}
