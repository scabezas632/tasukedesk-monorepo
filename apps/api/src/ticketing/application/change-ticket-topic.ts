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
  /** A topic of the ticket's product, as the caller typed it, or `null` to take the topic out. */
  readonly topicId: string | null;
  readonly correlationId?: string;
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
 * `ChangeTicketTopic` (ADR-0042, docs/04): the help desk classifies a ticket with any topic of its product's tree, a root or a subtopic (the panel invites the most specific one), or
 * takes the topic out. Who may: the members of the ticket's OWNER team with at least AGENT in the product (the policy, as for the priority); whoever does not see the ticket is told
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

  async execute(command: ChangeTicketTopicCommand): Promise<Result<void, ChangeTicketTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ChangeTicketTopicError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (this.access.viewerOf(command.actor, ticket).isNone()) return Err(new TicketNotFoundError());
      if (!this.access.canChangeTopic(command.actor, ticket)) return Err(new TopicChangeNotAllowedError());

      let topicId: string | null = null;
      if (command.topicId !== null) {
        // A value that is not an id is no topic of the product: the directory (a store of BSON UUIDs) never sees it.
        const canonical = canonicalUuid(command.topicId);
        const productId = ticket.toSnapshot().productId;
        if (canonical === undefined || productId === null || !(await this.topics.isActiveTopicOf(productId, canonical))) return Err(new TopicNotAvailableError());
        topicId = canonical;
      }
      const changed = ticket.changeTopic(topicId, await categoryOfTicket(this.statuses, ticket), ctx);
      if (changed.isErr()) return changed;
      if (ticket.peekEvents().length === 0) return Ok(undefined); // the topic it already has: nothing to write
      return this.tickets.save(ticket);
    });
  }
}
