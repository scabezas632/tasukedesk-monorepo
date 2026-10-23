import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError, TopicChangeNotAllowedError, TopicNotAvailableError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ChangeTicketTopicCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** A topic of the ticket's product, as the caller typed it. A change never takes the topic out (product decision, 2026-10-09). */
  readonly topicId: string;
  readonly correlationId?: string;
}

/** `changed` is `false` when the ticket already had that topic and nothing was written: what a bulk action reports as unchanged (ADR-0084 §4). */
export interface ChangeTicketTopicResult {
  readonly changed: boolean;
}

export type ChangeTicketTopicError =
  | TicketNotFoundError
  | TopicChangeNotAllowedError
  | TopicNotAvailableError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

/**
 * `ChangeTicketTopic` (ADR-0042, docs/04): the help desk classifies a ticket with any topic of its product's tree, a root or a subtopic (the panel invites the most specific one).
 * A ticket may open without a topic, but this never takes it out (product decision, 2026-10-09). Who may: every agent with a role in the ticket's product, whatever their team (the policy, ADR-0063 §2, as for the priority); whoever does not see the ticket is told
 * it does not exist, and one who sees it and may not is refused. The topic must be an ACTIVE topic of the ticket's product, as on intake (`TOPIC_NOT_AVAILABLE`). A CLOSED or
 * DISCARDED ticket takes nothing. The event and the audit entry carry the ticket, its product and the two topics by id (golden rule 7); the topic it already has writes nothing.
 */
export class ChangeTicketTopic {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly topics: TopicDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeTicketTopicCommand): Promise<Result<ChangeTicketTopicResult, ChangeTicketTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<ChangeTicketTopicResult, ChangeTicketTopicError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (!this.access.canRead(command.actor, ticket)) return Err(new TicketNotFoundError()); // ADR-0063: whoever reads it, not only who works it
      if (!this.access.canChangeTopic(command.actor, ticket)) return Err(new TopicChangeNotAllowedError());

      // The state of the ticket and the no-op come first (review R3): a CLOSED or discarded ticket answers 409 whatever the topic, and the topic it already has writes nothing even
      // when it was archived meanwhile. Only a real change asks whether the topic is an active one of the product. A value that is not an id never reaches the directory.
      const topicId = typeof command.topicId === 'string' ? (canonicalUuid(command.topicId) ?? command.topicId) : command.topicId;
      const changed = ticket.changeTopic(topicId, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok({ changed: false }); // the topic it already has: nothing to write
      const productId = ticket.toSnapshot().productId;
      if (productId === null || !(await this.topics.isActiveTopicOf(productId, topicId))) return Err(new TopicNotAvailableError());
      const saved = await this.tickets.save(ticket);
      return saved.isErr() ? saved : Ok({ changed: true });
    });
  }
}
