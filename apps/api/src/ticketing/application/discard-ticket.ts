import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketDiscardNotAllowedError, TicketNotDiscardableError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError } from '../domain/ticketing.errors.js';
import type { DiscardReason } from '../domain/ticket-vocabulary.js';
import { loadTicket } from './load-ticket.js';
import { isTriageTicket } from './ticket-access.policy.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface DiscardTicketCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** `SPAM`, `AUTOMATED` or `NOT_SUPPORT` (ADR-0024); anything else is refused. */
  readonly reason: string;
  readonly correlationId?: string;
}

export interface DiscardTicketResult {
  readonly reason: DiscardReason;
  readonly discardedAt: Date;
}

export type DiscardTicketError = TicketNotFoundError | TicketDiscardNotAllowedError | InvalidTicketDataError | TicketNotDiscardableError | TicketAlreadyExistsError | ConcurrencyError;

/**
 * `DiscardTicket` (ADR-0024, docs/04): a product ticket that is spam, an automatic mail or not a request for support leaves every
 * workflow for the system state `DISCARDED`. It is never deleted, the customer is NOT told (nothing is written for them and no message
 * is sent: golden rule 1 is not even asked) and it will count apart from the support metrics. Who may: the members of the ticket's
 * OWNER team with at least AGENT in the product (the policy); whoever does not see the ticket is told it does not exist, and one who sees
 * it and may not (a SUPERVISOR outside the team, the customer) is refused. What the ticket must be: in a status of category NEW (the
 * category, never the name) and never answered in public by an agent in any delivery state (the messages say; the aggregate does not know them).
 * A ticket in triage (no product yet) is discarded by any agent with a team (ADR-0024, ADR-0051), and only them.
 */
export class DiscardTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0059 §4): paused while the ticket is discarded, resumed when it is restored. */
    private readonly sla: TicketSlaKeeper,
  ) {}

  async execute(command: DiscardTicketCommand): Promise<Result<DiscardTicketResult, DiscardTicketError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<DiscardTicketResult, DiscardTicketError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (isTriageTicket(ticket)) {
        // ADR-0024, ADR-0051: a ticket in triage is discarded by any agent with a team; nobody else knows it exists.
        if (!this.access.canWorkTriage(command.actor)) return Err(new TicketNotFoundError());
      } else {
        if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
        if (!this.access.canDiscard(command.actor, ticket)) return Err(new TicketDiscardNotAllowedError());
      }

      const discarded = ticket.discard(command.reason, ctx);
      if (discarded.isErr()) return discarded;
      // Nothing is saved before this: a ticket that was answered is refused with nothing written, though the aggregate already moved in memory.
      if (await this.messages.hasPublicAgentMessage(ticket.id)) return Err(new TicketNotDiscardableError('HAS_PUBLIC_REPLY'));
      await this.sla.keep(ticket, ctx); // ADR-0059 §4: a discarded ticket's clocks pause
      const saved = await this.tickets.save(ticket);
      if (saved.isErr()) return saved;
      const info = ticket.discardInfo() as NonNullable<ReturnType<typeof ticket.discardInfo>>; // it was just discarded
      return Ok({ reason: info.reason, discardedAt: info.discardedAt });
    });
  }
}
