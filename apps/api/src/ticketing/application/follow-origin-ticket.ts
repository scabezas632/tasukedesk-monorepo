import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef, ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { resolvesDependency } from '../domain/ticket-dependency.js';
import type { OriginEndState } from '../domain/ticket-dependency.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import type { TicketState } from '../domain/ticket-vocabulary.js';

export interface FollowOriginTicketCommand {
  /** The system, in the tenant of the event that changed the ticket. */
  readonly actor: ActorRef;
  /** The ticket whose state changed: the origin ticket of the dependencies when an internal request was opened from it. */
  readonly originTicketId: string;
  /** When the ticket changed (the event's instant): `at` of the end the dependencies remember. */
  readonly occurredAt: Date;
  /** Who changed the origin ticket (the event's actor). It is recorded for the history of the rules and never notified (ADR-0154 §8). */
  readonly endedBy: ActorSummary;
  readonly correlationId?: string;
  readonly causationId?: string;
}

export interface FollowOriginTicketResult {
  /** How many dependencies recorded an event now (an end, or the end undone). */
  readonly changed: number;
}

/** ADR-0154 §1: how a ticket in this state counts as ended, or `null` when it is not (an open category, or triage). */
export function originEndOf(state: TicketState): OriginEndState | null {
  if (state.type === TicketStateType.DISCARDED) return 'DISCARDED';
  if (state.type !== TicketStateType.PRODUCT) return null;
  if (state.statusCategory === StatusCategory.SOLVED) return 'SOLVED';
  if (state.statusCategory === StatusCategory.CLOSED) return 'CLOSED';
  return null;
}

/**
 * ADR-0154 §8: keeps the dependencies of an origin ticket in step with it. It reads the origin ticket as it is NOW, never the event that woke it, so a late,
 * repeated or out-of-order event converges. A ticket SOLVED, CLOSED or DISCARDED tells each dependency whose request is still open (ADR-0154 §1: the dependent ticket
 * is not resolved, `resolvesDependency`) how it ended, at the event's instant; any other state makes every dependency that remembers an end forget it, whether
 * its request is open or not. The aggregate records each change once. A missing origin ticket or one without dependencies is left alone; a stale write answers
 * `ConcurrencyError`, which the caller retries.
 */
export class FollowOriginTicket {
  constructor(
    private readonly dependencies: TicketDependencyRepository,
    private readonly tickets: TicketRepository,
    private readonly uow: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: FollowOriginTicketCommand): Promise<Result<FollowOriginTicketResult, ConcurrencyError>> {
    const originTicketId = canonicalUuid(command.originTicketId);
    if (originTicketId === undefined) return Ok({ changed: 0 });
    return this.uow.run(async (): Promise<Result<FollowOriginTicketResult, ConcurrencyError>> => {
      const origin = await this.tickets.findById(originTicketId);
      if (origin.isNone()) return Ok({ changed: 0 });
      const dependencies = await this.dependencies.listByOriginTicket(originTicketId);
      const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
      const end = originEndOf(origin.unwrap().ticketState);
      let changed = 0;
      for (const dependency of dependencies) {
        let recorded = false;
        if (end === null) {
          recorded = dependency.markOriginReopened(ctx);
        } else {
          const dependent = await this.tickets.findById(dependency.dependentTicketId);
          if (dependent.isSome() && !resolvesDependency(dependent.unwrap().ticketState)) recorded = dependency.markOriginEnded(end, command.occurredAt, command.endedBy, ctx);
        }
        if (!recorded) continue;
        const saved = await this.dependencies.save(dependency);
        if (saved.isErr()) return Err(saved.unwrapErr());
        changed += 1;
      }
      return Ok({ changed });
    });
  }
}
