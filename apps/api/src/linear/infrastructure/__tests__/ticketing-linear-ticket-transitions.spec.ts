import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { AddInternalNote } from '../../../ticketing/application/add-internal-note.js';
import type { TransitionTicket } from '../../../ticketing/application/transition-ticket.js';
import {
  InvalidMessageDataError,
  InvalidTicketDataError,
  InvalidTransitionError,
  NoteNotAllowedError,
  TicketAlreadyExistsError,
  TicketHasOpenDependenciesError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TransitionNotAllowedError,
  TransitionValidationFailedError,
} from '../../../ticketing/domain/ticketing.errors.js';
import type { LinearIntegrationActor } from '../../application/ports/linear-ticket-transitions.js';
import { TicketingLinearTicketTransitions } from '../ticketing-linear-ticket-transitions.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const STATUS = '00000000-0000-7000-8000-0000000000b2';
const NOTE = '00000000-0000-4000-8000-0000000000f9';
const integration: LinearIntegrationActor = { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: '00000000-0000-7000-8000-0000000000a1', connectionId: '00000000-0000-7000-8000-00000000c0c1' };
type Moved = Awaited<ReturnType<TransitionTicket['execute']>>;
type Noted = Awaited<ReturnType<AddInternalNote['execute']>>;

const adapter = (moved: () => Moved, noted: () => Noted = () => Ok({ messageId: NOTE })) => {
  const calls: { transitions: unknown[]; notes: unknown[] } = { transitions: [], notes: [] };
  const transitions = new TicketingLinearTicketTransitions({
    transitionTicket: { execute: (command) => (calls.transitions.push(command), Promise.resolve(moved())) },
    addInternalNote: { execute: (command) => (calls.notes.push(command), Promise.resolve(noted())) },
  });
  return { transitions, calls };
};

/** ADR-0124 §6, ADR-0126 §2: the status sync writes through `TransitionTicket` and `AddInternalNote` only, which decide; their refusals are a closed set. */
describe('TicketingLinearTicketTransitions', () => {
  it('moves the ticket through TransitionTicket, as the actor it is given, never confirming open dependencies', async () => {
    const { transitions, calls } = adapter(() => Ok({ statusId: STATUS, statusCategory: 'SOLVED' }));

    expect((await transitions.transition({ actor: integration, ticketId: TICKET, toStatusId: STATUS, correlationId: 'd-1' })).isOk()).toBe(true);
    expect(calls.transitions).toEqual([{ actor: integration, ticketId: TICKET, toStatusId: STATUS, correlationId: 'd-1' }]);
  });

  it.each([
    ['open escalations (golden rule 6)', new TransitionValidationFailedError('NO_OPEN_ESCALATIONS'), 'OPEN_ESCALATIONS'],
    ['a ticket the actor does not work', new TicketNotFoundError(), 'NOT_ALLOWED'],
    ['a condition of the edge', new TransitionNotAllowedError(), 'NOT_ALLOWED'],
    ['no edge to that status', new InvalidTransitionError('NOT_IN_WORKFLOW'), 'NOT_ALLOWED'],
    ['a closed ticket', new TicketNotModifiableError('CLOSED'), 'NOT_ALLOWED'],
    ['open dependencies', new TicketHasOpenDependenciesError([]), 'NOT_ALLOWED'],
    ['a status the ticket cannot take', new InvalidTicketDataError('statusId'), 'NOT_ALLOWED'],
    ['a ticket that changed meanwhile', new ConcurrencyError('Ticket', TICKET), 'CONFLICT'],
    ['a write that raced on a unique key', new TicketAlreadyExistsError('SPLIT'), 'CONFLICT'],
  ])('answers %s as its refusal', async (_, error, refusal) => {
    const { transitions } = adapter(() => Err(error));

    expect((await transitions.transition({ actor: integration, ticketId: TICKET, toStatusId: STATUS, correlationId: 'd-1' })).unwrapErr()).toBe(refusal);
  });

  it('leaves the fixed note through AddInternalNote as the integration, plain, once per id', async () => {
    const { transitions, calls } = adapter(() => Ok({ statusId: STATUS, statusCategory: 'SOLVED' }), () => Ok({ messageId: NOTE, alreadyAdded: true }));

    expect((await transitions.addRefusalNote({ actor: integration, ticketId: TICKET, noteId: NOTE, body: 'Fixed words', correlationId: 'd-1' })).isOk()).toBe(true);
    expect(calls.notes).toEqual([{ actor: integration, ticketId: TICKET, body: 'Fixed words', bodyFormat: 'PLAIN', noteId: NOTE, correlationId: 'd-1' }]);
  });

  it.each([
    ['a ticket that takes no note (closed)', new TicketNotModifiableError('CLOSED'), 'NOT_ALLOWED'],
    ['a ticket out of the product', new TicketNotFoundError(), 'NOT_ALLOWED'],
    ['a note the policy refuses', new NoteNotAllowedError(), 'NOT_ALLOWED'],
    ['a ticket that changed meanwhile', new ConcurrencyError('Ticket', TICKET), 'CONFLICT'],
  ])('answers %s as the note\'s refusal', async (_, error, refusal) => {
    const { transitions } = adapter(() => Ok({ statusId: STATUS, statusCategory: 'SOLVED' }), () => Err(error));

    expect((await transitions.addRefusalNote({ actor: integration, ticketId: TICKET, noteId: NOTE, body: 'x', correlationId: 'd-1' })).unwrapErr()).toBe(refusal);
  });

  it('throws on a note the ticketing context finds invalid: a bug of this integration, never a refusal', async () => {
    const { transitions } = adapter(() => Ok({ statusId: STATUS, statusCategory: 'SOLVED' }), () => Err(new InvalidMessageDataError('body')));

    await expect(transitions.addRefusalNote({ actor: integration, ticketId: TICKET, noteId: NOTE, body: '', correlationId: 'd-1' })).rejects.toThrow('INVALID_MESSAGE_DATA');
  });
});
