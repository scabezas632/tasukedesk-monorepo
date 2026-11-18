import { describe, expect, it } from 'vitest';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import {
  AliasNotAvailableError,
  TagChangeNotAllowedError,
  TagNotAvailableError,
  TicketTagLimitReachedError,
  AssigneeNotInProductError,
  ConversationClosedError,
  AssignmentNotAllowedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  InvalidTicketQueryError,
  MessageNotAllowedError,
  MessageNotFoundError,
  MessageNotSplittableError,
  NoteNotAllowedError,
  OpenTicketNotAllowedError,
  ProductNotAcceptingTicketsError,
  RequesterConflictError,
  SplitNotAllowedError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TicketNotReopenableError,
  TopicNotAvailableError,
} from '../ticketing.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

// Golden rule 7: the message of an error becomes the `detail` of a problem. The id of a ticket in a path is text the caller typed
// (anything up to a bound), so it can be an address or a name: the message never repeats it, only the fixed words do. Each message
// is pinned to the word, so a change that lets a value into one shows up here.
describe('the errors of ticketing carry no input in their message', () => {
  it.each<[DomainError, string, string]>([
    [new TicketNotFoundError(), 'TICKET_NOT_FOUND', 'Ticket not found'],
    [new InvalidTicketDataError('contact'), 'INVALID_TICKET_DATA', 'Invalid ticket data: contact'],
    [new InvalidMessageDataError('body'), 'INVALID_MESSAGE_DATA', 'Invalid message data: body'],
    [new TicketAlreadyExistsError('EXTERNAL_ID'), 'TICKET_ALREADY_EXISTS', 'A ticket already exists for that external id'],
    [new TicketAlreadyExistsError('FOLLOW_UP'), 'TICKET_ALREADY_EXISTS', 'A follow-up ticket already exists for that ticket'],
    [new TicketAlreadyExistsError('SPLIT'), 'TICKET_ALREADY_EXISTS', 'A ticket already exists for that message'],
    [new TicketNotModifiableError('CLOSED'), 'TICKET_NOT_MODIFIABLE', 'The ticket cannot be changed: CLOSED'],
    [new TicketNotReopenableError('NOT_SOLVED'), 'TICKET_NOT_REOPENABLE', 'The ticket cannot be reopened: NOT_SOLVED'],
    [new SplitNotAllowedError(), 'SPLIT_NOT_ALLOWED', 'This actor cannot split this ticket'],
    [new MessageNotFoundError(), 'MESSAGE_NOT_FOUND', 'Message not found'],
    [new MessageNotSplittableError('NOT_PUBLIC'), 'MESSAGE_NOT_SPLITTABLE', 'The message cannot be split into a ticket: NOT_PUBLIC'],
    [new ConversationClosedError(), 'CONVERSATION_CLOSED', 'This conversation can no longer receive messages'], // says nothing of a discard, its reason or its date (ADR-0035 section 3)
    [new OpenTicketNotAllowedError(), 'OPEN_TICKET_NOT_ALLOWED', 'This actor cannot open tickets'],
    [new MessageNotAllowedError(), 'MESSAGE_NOT_ALLOWED', 'This actor cannot write a customer message on this ticket'],
    [new NoteNotAllowedError(), 'NOTE_NOT_ALLOWED', 'This actor cannot add an internal note to this ticket'],
    [new AssignmentNotAllowedError(), 'ASSIGNMENT_NOT_ALLOWED', 'This actor cannot assign this ticket to that agent'],
    [new AssigneeNotInProductError(), 'ASSIGNEE_NOT_IN_PRODUCT', 'The agent is not an active agent of the product of the ticket'],
    [new TopicNotAvailableError(), 'TOPIC_NOT_AVAILABLE', 'The topic does not exist in this product or is archived'],
    [new AliasNotAvailableError(), 'ALIAS_NOT_AVAILABLE', 'The alias is not offered by this widget'], // ADR-0116 §9: never the alias, the group or the product
    [new TagChangeNotAllowedError(), 'TAG_CHANGE_NOT_ALLOWED', 'This actor cannot change the tags of this ticket'],
    [new TagNotAvailableError(), 'TAG_NOT_AVAILABLE', 'The tag does not exist in this product or is archived'],
    [new TicketTagLimitReachedError(50), 'TICKET_TAG_LIMIT_REACHED', 'A ticket keeps at most 50 tags'],
    [new RequesterConflictError(), 'REQUESTER_CONFLICT', 'The requester could not be settled because of a concurrent request'],
    // ADR-0095 §9: a move names the destination it typed, and no error repeats a value of the request.
    [new ProductNotAcceptingTicketsError(), 'PRODUCT_NOT_ACCEPTING_TICKETS', 'The product does not take tickets'],
    [new ProductNotFoundError(PRODUCT), 'PRODUCT_NOT_FOUND', 'The product does not exist'],
  ])('%s says only its fixed words', (error, code, message) => {
    expect([error.code, error.message]).toEqual([code, message]);
  });

  // The `detail` of the problem is the only thing that tells the caller which parameter to fix: it names the field and nothing of the value.
  it.each(['limit', 'cursor', 'productId', 'ownerTeamId', 'statusCategory', 'assignee'] as const)('an invalid query names the field %s', (field) => {
    const error = new InvalidTicketQueryError(field);
    expect([error.code, error.message]).toEqual(['INVALID_TICKET_QUERY', `Invalid ticket query: ${field}`]);
  });
});
