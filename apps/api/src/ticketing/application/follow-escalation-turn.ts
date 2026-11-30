import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { EscalationWindow } from './escalation-window.js';
import type { OpenEscalationsReader } from './ports/open-escalations.reader.js';

export interface FollowEscalationTurnCommand {
  /** The system, in the tenant of the escalation event. */
  readonly actor: ActorRef;
  /** The tickets the escalation links, each with its own window. */
  readonly ticketIds: readonly string[];
  readonly correlationId?: string;
  readonly causationId?: string;
}

/**
 * ADR-0125 §3: an escalation entered or left AWAITING_INFORMATION (ADR-0055 §8): the window of each ticket it links recomputes whose turn it is
 * (`EscalationWindow`), from the escalations and dependencies as they are NOW, so a repeated or late event converges. One unit of work per ticket; a ticket
 * that does not exist (or an id that is not one) is skipped. A stale write answers `ConcurrencyError`, which the caller retries.
 */
export class FollowEscalationTurn {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly uow: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    private readonly escalations: OpenEscalationsReader,
    private readonly window: EscalationWindow,
  ) {}

  async execute(command: FollowEscalationTurnCommand): Promise<Result<void, ConcurrencyError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    for (const raw of command.ticketIds) {
      const ticketId = canonicalUuid(raw);
      if (ticketId === undefined) continue;
      const followed = await this.uow.run(async (): Promise<Result<void, ConcurrencyError>> => {
        const found = await this.tickets.findById(ticketId);
        if (found.isNone()) return Ok(undefined);
        const ticket = found.unwrap();
        await this.window.follow(ticket, { openEscalations: await this.escalations.hasOpenEscalations(ticketId), opened: null, closed: null }, ctx);
        const saved = await this.tickets.save(ticket);
        if (saved.isOk()) return Ok(undefined);
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error);
        throw error; // a ticket that already exists cannot be the answer to saving an existing one: a bug of ours
      });
      if (followed.isErr()) return followed;
    }
    return Ok(undefined);
  }
}
