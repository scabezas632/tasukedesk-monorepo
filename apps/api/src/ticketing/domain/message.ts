import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { MessageVisibility } from './ticket-vocabulary.js';
import { InvalidMessageDataError } from './ticketing.errors.js';

export interface MessageAuthor {
  /** Customers write public messages and agents write internal notes: there is no other pair (golden rules 1 and 2). */
  type: 'CONTACT' | 'AGENT';
  id: string;
}

export interface MessageSnapshot {
  id: string;
  version: number;
  ticketId: string;
  visibility: MessageVisibility;
  author: MessageAuthor;
  /** PERSONAL DATA: whatever a person typed. Never in an event, a log line or a span; stored apart under `pii` so it can be anonymized. */
  body: string;
  createdAt: Date;
}

export const CUSTOMER_MESSAGE_ADDED = 'ticketing.customer-message-added';
export const INTERNAL_NOTE_ADDED = 'ticketing.internal-note-added';

/** Generous for an e-mail, small enough that a request cannot be used to fill the store. A limit of the model, not of a channel. */
export const MAX_MESSAGE_BODY = 20_000;

const invalid = (field: ConstructorParameters<typeof InvalidMessageDataError>[0]): Result<never, InvalidMessageDataError> => Err(new InvalidMessageDataError(field));

/** The body is kept exactly as it was sent (an e-mail quotes, a person indents). Only an empty one and a NUL are refused. */
export const isAcceptableMessageBody = (body: string): boolean => body.trim() !== '' && body.length <= MAX_MESSAGE_BODY && !body.includes('\u0000');

/**
 * A message of a ticket (docs/03): `PUBLIC` is what the customer sees, `INTERNAL` is a note that never leaves through a
 * customer channel (golden rule 2). Its own aggregate in its own collection, created once and never edited here. This slice
 * has the two messages that exist before replying to the customer does: the customer's own (always public) and an agent's
 * internal note. A public message written by an agent is `ReplyToCustomer`, which is not built yet and is the only way to
 * reach the customer (golden rule 1), so no factory here makes one.
 *
 * The body is personal data. The events it records carry ids and the visibility, never a character of it.
 */
export class Message extends AggregateRoot<string> {
  private constructor(private readonly state: MessageSnapshot) {
    super(state.id, state.version);
  }

  /** A customer writes in a ticket that exists. */
  static customerMessage(input: { ticketId: string; productId: string; contactId: string; body: string }, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    const message = Message.create(MessageVisibility.PUBLIC, { ticketId: input.ticketId, productId: input.productId, body: input.body, authorType: 'CONTACT', authorId: input.contactId }, ctx.nextId(), ctx);
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.record(eventOf(CUSTOMER_MESSAGE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.PUBLIC }, ctx));
    return Ok(created);
  }

  /**
   * The request that opens a ticket is its first message. The ticket's own event names it (`ticket-opened`), so it announces
   * nothing by itself, and its id is given because that event is recorded before it is built.
   */
  static openingMessage(input: { id: string; ticketId: string; contactId: string; body: string }, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.id)) return invalid('messageId');
    return Message.create(MessageVisibility.PUBLIC, { ticketId: input.ticketId, body: input.body, authorType: 'CONTACT', authorId: input.contactId }, input.id, ctx);
  }

  /** An agent leaves a note. Whether this agent may see the ticket is the use case's to decide: the policy needs the ticket. */
  static internalNote(input: { ticketId: string; productId: string; agentId: string; body: string }, ctx: DomainContext): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    const message = Message.create(MessageVisibility.INTERNAL, { ticketId: input.ticketId, body: input.body, authorType: 'AGENT', authorId: input.agentId }, ctx.nextId(), ctx);
    if (message.isErr()) return message;
    const created = message.unwrap();
    created.record(eventOf(INTERNAL_NOTE_ADDED, { type: 'Message', id: created.id, productId: input.productId }, { ticketId: input.ticketId, productId: input.productId, messageId: created.id, visibility: MessageVisibility.INTERNAL }, ctx));
    return Ok(created);
  }

  static fromSnapshot(snapshot: MessageSnapshot): Message {
    return new Message(copy(snapshot));
  }

  get ticketId(): string {
    return this.state.ticketId;
  }

  get visibility(): MessageVisibility {
    return this.state.visibility;
  }

  toSnapshot(): MessageSnapshot {
    return copy({ ...this.state, version: this.version });
  }

  private static create(
    visibility: MessageVisibility,
    input: { ticketId: string; body: string; authorType: MessageAuthor['type']; authorId: string; productId?: string },
    id: string,
    ctx: DomainContext,
  ): Result<Message, InvalidMessageDataError> {
    if (!isCanonicalUuid(input.ticketId)) return invalid('ticketId');
    if (input.productId !== undefined && !isCanonicalUuid(input.productId)) return invalid('productId');
    if (!isCanonicalUuid(input.authorId)) return invalid('authorId');
    if (!isAcceptableMessageBody(input.body)) return invalid('body');
    return Ok(new Message({ id, version: 0, ticketId: input.ticketId, visibility, author: { type: input.authorType, id: input.authorId }, body: input.body, createdAt: ctx.now }));
  }
}

function copy(snapshot: MessageSnapshot): MessageSnapshot {
  return { ...snapshot, author: { ...snapshot.author }, createdAt: new Date(snapshot.createdAt) };
}
