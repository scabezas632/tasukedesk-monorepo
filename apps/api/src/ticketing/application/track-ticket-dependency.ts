import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { resolvesDependency } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import type { TicketState } from '../domain/ticket-vocabulary.js';
import type { EscalationWindow } from './escalation-window.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';

export interface TrackTicketDependencyCommand {
  /** The system, in the tenant of the event that changed the ticket. */
  readonly actor: ActorRef;
  /** The ticket whose state changed: the dependent ticket of a dependency when an internal request opened it. */
  readonly dependentTicketId: string;
  /** When the ticket changed (the event's instant): the dependency's `resolvedAt`. */
  readonly occurredAt: Date;
  readonly correlationId?: string;
  readonly causationId?: string;
}

export interface TrackTicketDependencyResult {
  /** Whether the dependency was resolved or reopened now (and its event recorded). The origin ticket may move either way (ADR-0125 §2). */
  readonly changed: boolean;
}

/**
 * ADR-0110 §3: keeps a dependency in step with its dependent ticket. It reads the ticket as it is NOW, never the event that woke it, so a late, repeated or
 * out-of-order event converges: a ticket SOLVED, CLOSED or DISCARDED resolves the dependency (at the event's instant, the first time only), any other state reopens
 * it. Both are idempotent on the aggregate, so a redelivered event records nothing. A ticket that no internal request opened, or that cannot be read, is left
 * alone. A stale write answers `ConcurrencyError`, which the caller retries.
 *
 * ADR-0125 §2: the dependency is an item of the escalation window of its origin ticket (`EscalationWindow`, shared with the escalations). On every event, changed
 * or not, the window follows the dependency as it is now: an open one opens the window when the origin tracks none and has no open escalation; one that just
 * closed closes it when nothing else is open, remembering whether the dependent ticket ended SOLVED or CLOSED. The origin ticket is saved every time, so two
 * dependencies (or a dependency and an escalation) that change at once conflict on it and the loser runs again. A missing origin ticket is left alone.
 */
export class TrackTicketDependency {
  constructor(
    private readonly dependencies: TicketDependencyRepository,
    private readonly tickets: TicketRepository,
    private readonly uow: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly escalations: OpenEscalationsReader,
    private readonly window: EscalationWindow,
  ) {}

  async execute(command: TrackTicketDependencyCommand): Promise<Result<TrackTicketDependencyResult, ConcurrencyError>> {
    const dependentTicketId = canonicalUuid(command.dependentTicketId);
    if (dependentTicketId === undefined) return Ok({ changed: false });
    return this.uow.run(async (): Promise<Result<TrackTicketDependencyResult, ConcurrencyError>> => {
      const found = await this.dependencies.findByDependentTicket(dependentTicketId);
      if (found.isNone()) return Ok({ changed: false });
      const ticket = await this.tickets.findById(dependentTicketId);
      if (ticket.isNone()) return Ok({ changed: false });
      const dependency = found.unwrap();
      const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
      const dependentState = ticket.unwrap().ticketState;
      const changed = resolvesDependency(dependentState) ? dependency.markResolved(command.occurredAt, ctx) : dependency.markReopened(ctx);
      if (changed) {
        const saved = await this.dependencies.save(dependency);
        if (saved.isErr()) return saved;
      }
      const origin = await this.tickets.findById(dependency.originTicketId);
      if (origin.isNone()) return Ok({ changed });
      const closed = changed && !dependency.isOpen ? { resolved: endsResolved(dependentState) } : null;
      const openEscalations = await this.escalations.hasOpenEscalations(dependency.originTicketId);
      await this.window.follow(origin.unwrap(), { openEscalations, opened: dependency.isOpen ? 'DEPENDENCY' : null, closed, dependency }, ctx);
      const synced = await this.save(origin.unwrap());
      if (synced.isErr()) return synced;
      return Ok({ changed });
    });
  }

  private async save(ticket: Ticket): Promise<Result<void, ConcurrencyError>> {
    const saved = await this.tickets.save(ticket);
    if (saved.isOk()) return Ok(undefined);
    const error = saved.unwrapErr();
    if (error instanceof ConcurrencyError) return Err(error);
    throw error; // a ticket that already exists cannot be the answer to saving an existing one: a bug of ours
  }
}

/** ADR-0125 §2: a dependency counts as resolved for its window when its dependent ticket ended SOLVED or CLOSED; a DISCARDED one was not resolved. */
function endsResolved(state: TicketState): boolean {
  return state.type === TicketStateType.PRODUCT && (state.statusCategory === StatusCategory.SOLVED || state.statusCategory === StatusCategory.CLOSED);
}
