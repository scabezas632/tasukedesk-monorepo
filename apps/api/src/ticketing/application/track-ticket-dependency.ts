import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { resolvesDependency } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';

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
  /** Whether the dependency was resolved or reopened now (and its event recorded). */
  readonly changed: boolean;
}

/**
 * ADR-0110 §3: keeps a dependency in step with its dependent ticket. It reads the ticket as it is NOW, never the event that woke it, so a late, repeated or
 * out-of-order event converges: a ticket SOLVED, CLOSED or DISCARDED resolves the dependency (at the event's instant, the first time only), any other state reopens
 * it. Both are idempotent on the aggregate, so a redelivered event records nothing. A ticket that no internal request opened, or that cannot be read, is left
 * alone. A stale write answers `ConcurrencyError`, which the caller retries.
 */
export class TrackTicketDependency {
  constructor(
    private readonly dependencies: TicketDependencyRepository,
    private readonly tickets: TicketRepository,
    private readonly uow: UnitOfWork,
    private readonly contexts: DomainContextFactory,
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
      const changed = resolvesDependency(ticket.unwrap().ticketState) ? dependency.markResolved(command.occurredAt, ctx) : dependency.markReopened(ctx);
      if (!changed) return Ok({ changed: false });
      const saved = await this.dependencies.save(dependency);
      if (saved.isErr()) return saved;
      return Ok({ changed: true });
    });
  }
}
