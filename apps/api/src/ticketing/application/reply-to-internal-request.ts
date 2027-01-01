import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isAcceptableMessageBody } from '../domain/message.js';
import type { TicketDependencyRepository } from '../domain/ticket-dependency.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketStateType } from '../domain/ticket-vocabulary.js';
import { InternalRequestReplyNotAllowedError, InvalidMessageDataError, TicketNotFoundError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { InvalidTicketDataError, TicketAlreadyExistsError, TicketNotReopenableError } from '../domain/ticketing.errors.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { RequesterMessageWriter } from './requester-message-writer.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ReplyToInternalRequestCommand {
  /** The agent who writes, authenticated with a Tasuke access token: only the interlocutor of the dependency may. */
  readonly actor: ActorRef;
  /** The ticket the request was opened from: the one the agent works. */
  readonly originTicketId: string;
  /** The ticket of the other product the request opened. */
  readonly dependentTicketId: string;
  /** What the agent writes to the other product. Personal data: it only reaches the message. */
  readonly body: string;
  readonly correlationId?: string;
}

export interface InternalRequestMessageWritten {
  readonly messageId: string;
}

export type ReplyToInternalRequestError =
  | TicketNotFoundError
  | InternalRequestReplyNotAllowedError
  | InvalidMessageDataError
  | InvalidTicketDataError
  | TicketNotModifiableError
  | TicketNotReopenableError
  | TicketAlreadyExistsError
  | ConcurrencyError;

export interface ReplyToInternalRequestDeps {
  readonly tickets: TicketRepository;
  readonly dependencies: TicketDependencyRepository;
  readonly statuses: StatusDirectory;
  readonly access: TicketAccessPolicy;
  readonly writer: RequesterMessageWriter;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/**
 * `ReplyToInternalRequest` (ADR-0110 §5): the interlocutor of an internal request (the origin ticket's current assignee, else the agent who opened it; computed
 * on every call, never stored) writes to the other product from the origin ticket. The message is added to the DEPENDENT ticket as a message of its requester,
 * signed by the agent (`writtenByAgentId`), and does to it what a customer's answer does (`RequesterMessageWriter`): a WAITING_CUSTOMER ticket goes back to work,
 * a SOLVED one is reopened, the SLA follows; `customer-message-added` announces it with the agent's id, so rules and clocks react as to a requester's reply.
 *
 * Whoever does not read the origin ticket, and a dependent ticket that is not a dependency of it, are told it does not exist; any other reader of the origin is
 * refused (`InternalRequestReplyNotAllowedError`). A CLOSED or discarded dependent ticket takes nothing (`TicketNotModifiableError`): never a follow-up, a new
 * request is opened instead. It never writes on the origin ticket and has no access to the customer's outbound port (golden rule 1).
 */
export class ReplyToInternalRequest {
  constructor(private readonly deps: ReplyToInternalRequestDeps) {}

  async execute(command: ReplyToInternalRequestCommand): Promise<Result<InternalRequestMessageWritten, ReplyToInternalRequestError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT') return Err(new InternalRequestReplyNotAllowedError()); // the agents' route only: never a customer, a key or a rule
    if (!isAcceptableMessageBody(command.body)) return Err(new InvalidMessageDataError('body'));
    const d = this.deps;
    const ctx = d.contexts.create({ actor, correlationId: command.correlationId });
    return d.unitOfWork.run(async (): Promise<Result<InternalRequestMessageWritten, ReplyToInternalRequestError>> => {
      const loaded = await loadTicket(d.tickets, command.originTicketId);
      if (loaded.isErr()) return loaded;
      const origin = loaded.unwrap();
      if (!d.access.canRead(actor, origin)) return Err(new TicketNotFoundError());
      if (origin.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5; the dependent one says it by itself
      const dependentTicketId = canonicalUuid(command.dependentTicketId);
      const found = dependentTicketId === undefined ? undefined : await d.dependencies.findByDependentTicket(dependentTicketId);
      if (found === undefined || found.isNone() || found.unwrap().originTicketId !== origin.id) return Err(new TicketNotFoundError());
      if (found.unwrap().interlocutorFor(origin.assigneeId) !== actor.agentId) return Err(new InternalRequestReplyNotAllowedError());
      if (!d.access.canRequestFromAnotherProduct(actor, origin)) return Err(new InternalRequestReplyNotAllowedError()); // ADR-0121 §3: never a VIEWER, even the opener

      const dependentLoaded = await loadTicket(d.tickets, found.unwrap().dependentTicketId);
      if (dependentLoaded.isErr()) return dependentLoaded;
      const dependent = dependentLoaded.unwrap();
      if (dependent.ticketState.type === TicketStateType.DISCARDED) return Err(new TicketNotModifiableError('DISCARDED'));
      const category = await categoryOfTicket(d.statuses, dependent);
      if (category === StatusCategory.CLOSED) return Err(new TicketNotModifiableError('CLOSED'));
      const added = await d.writer.addTo(dependent, category, { contactId: dependent.contactId, productId: dependent.productId, writtenByAgentId: actor.agentId }, command.body, ctx);
      // Without e-mail extras the writer never answers `EmailAlreadyReceivedError`: what remains is this use case's union.
      if (added.isErr()) return added as Result<never, ReplyToInternalRequestError>;
      return Ok({ messageId: added.unwrap().messageId });
    });
  }
}
