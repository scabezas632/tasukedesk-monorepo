import { describe, expect, it } from 'vitest';
import {
  AssigneeNotInTeamError,
  AssignmentNotAllowedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  MessageNotAllowedError,
  NoteNotAllowedError,
  OpenTicketNotAllowedError,
  RequesterConflictError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TopicNotAvailableError,
} from '../ticketing.errors.js';

// Golden rule 7: the message of an error becomes the `detail` of a problem. The id of a ticket in a path is text the caller typed
// (anything up to a bound), so it can be an address or a name: the message never repeats it, only the fixed words do.
describe('the errors of ticketing carry no input in their message', () => {
  it('answers "not found" in fixed words: the id the caller asked for is not part of it', () => {
    const error = new TicketNotFoundError();
    expect(error.message).toBe('Ticket not found');
    expect(error.code).toBe('TICKET_NOT_FOUND');
  });

  it.each([
    new InvalidTicketDataError('contact'),
    new InvalidMessageDataError('body'),
    new TicketAlreadyExistsError('EXTERNAL_ID'),
    new TicketNotModifiableError('CLOSED'),
    new OpenTicketNotAllowedError(),
    new MessageNotAllowedError(),
    new NoteNotAllowedError(),
    new AssignmentNotAllowedError(),
    new AssigneeNotInTeamError(),
    new TopicNotAvailableError(),
    new RequesterConflictError(),
  ])('says only fixed words and field names: %s', (error) => {
    expect(error.message).toMatch(/^[A-Za-z :_]+$/);
    expect(error.message).not.toMatch(/[@0-9]/);
  });
});
