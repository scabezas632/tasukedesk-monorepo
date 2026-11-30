import { describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import {
  AttachmentNotFoundError,
  EmailAlreadyReceivedError,
  InvalidMessageDataError,
  InvalidMessageMarkdownError,
  MailboxReadOnlyError,
  NoteNotAllowedError,
  ReplyMarkNotApplicableError,
  ReplyNotAllowedError,
  ReplySettingsUnavailableError,
  TicketAlreadyExistsError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../../../ticketing/domain/ticketing.errors.js';
import type { LinearTicketWrite, LinearWriteRefusal } from '../../application/ports/linear-ticket-writer.js';
import { TicketingLinearTicketWriter } from '../ticketing-linear-ticket-writer.js';

const write: LinearTicketWrite = {
  actor: { type: 'AGENT', tenantId: 'tenant-1' as TenantId, agentId: '00000000-0000-7000-8000-0000000000a9', tenantAdmin: false, memberships: [], teamIds: [] },
  ticketId: '00000000-0000-7000-8000-0000000000c1',
  body: 'Fixed in v2.3',
  correlationId: 'd-1',
};

const refusalOf = (result: Result<unknown, LinearWriteRefusal>): LinearWriteRefusal => {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
};

/** The writer over use cases that answer `error`, or a message when none is given. */
const writerAnswering = (error?: DomainError) => {
  const calls: unknown[] = [];
  const answer = (command: unknown) => {
    calls.push(command);
    return Promise.resolve(error === undefined ? Ok({ messageId: 'm-1' }) : Err(error));
  };
  // The use cases' error unions are wider than one class; the writer reads only `instanceof` and `code`.
  const useCases = { addInternalNote: { execute: answer }, replyToCustomer: { execute: answer } } as unknown as ConstructorParameters<typeof TicketingLinearTicketWriter>[0];
  return { writer: new TicketingLinearTicketWriter(useCases), calls };
};

/** ADR-0124 §3: how the ticketing use cases' answers become the comment sync's outcomes, each mapping on its own (t6e). */
describe('TicketingLinearTicketWriter', () => {
  it('writes the note and the reply as the panel\'s MARKDOWN, as the agent, with the delivery as their correlation', async () => {
    const { writer, calls } = writerAnswering();

    expect(expectOk(await writer.addInternalNote(write))).toEqual({ messageId: 'm-1' });
    expect(expectOk(await writer.replyToCustomer(write))).toEqual({ messageId: 'm-1' });
    expect(calls).toEqual([
      { actor: write.actor, ticketId: write.ticketId, body: write.body, bodyFormat: 'MARKDOWN', correlationId: 'd-1' },
      { actor: write.actor, ticketId: write.ticketId, body: write.body, bodyFormat: 'MARKDOWN', correlationId: 'd-1' },
    ]);
  });

  it.each([
    ['TicketNotFoundError', new TicketNotFoundError()],
    ['NoteNotAllowedError', new NoteNotAllowedError()],
    ['TicketNotModifiableError', new TicketNotModifiableError('CLOSED')],
  ])('answers a note refused with %s as NOT_ALLOWED: a retry cannot change it', async (_, error) => {
    expect(refusalOf(await writerAnswering(error).writer.addInternalNote(write))).toBe('NOT_ALLOWED');
  });

  it.each([
    ['TicketNotFoundError', new TicketNotFoundError()],
    ['ReplyNotAllowedError', new ReplyNotAllowedError()],
    ['TicketNotModifiableError', new TicketNotModifiableError('DISCARDED')],
    ['MailboxReadOnlyError', new MailboxReadOnlyError()],
    ['ReplyMarkNotApplicableError', new ReplyMarkNotApplicableError()],
  ])('answers a reply refused with %s as NOT_ALLOWED: the comment then enters as a note', async (_, error) => {
    expect(refusalOf(await writerAnswering(error).writer.replyToCustomer(write))).toBe('NOT_ALLOWED');
  });

  it.each([
    ['a note', 'ConcurrencyError', 'addInternalNote', new ConcurrencyError('Ticket', 't-1')],
    ['a note', 'TicketAlreadyExistsError', 'addInternalNote', new TicketAlreadyExistsError('EXTERNAL_ID')],
    ['a reply', 'ConcurrencyError', 'replyToCustomer', new ConcurrencyError('Ticket', 't-1')],
    ['a reply', 'TicketAlreadyExistsError', 'replyToCustomer', new TicketAlreadyExistsError('EXTERNAL_ID')],
    ['a reply', 'ReplySettingsUnavailableError', 'replyToCustomer', new ReplySettingsUnavailableError()],
  ] as const)('answers %s that failed with %s as CONFLICT, for the task to try again (never a refusal: the customer\'s answer must not become a note)', async (_, __, method, error) => {
    expect(refusalOf(await writerAnswering(error).writer[method](write))).toBe('CONFLICT');
  });

  it.each([
    ['a note', 'InvalidMessageDataError', 'addInternalNote', new InvalidMessageDataError('body')],
    ['a note', 'InvalidMessageMarkdownError', 'addInternalNote', new InvalidMessageMarkdownError('ATTACHMENT_NOT_INLINE_IMAGE')],
    ['a note', 'AttachmentNotFoundError', 'addInternalNote', new AttachmentNotFoundError()],
    ['a note', 'EmailAlreadyReceivedError', 'addInternalNote', new EmailAlreadyReceivedError()],
    ['a reply', 'InvalidMessageDataError', 'replyToCustomer', new InvalidMessageDataError('body')],
    ['a note', 'ReplyNotAllowedError (not a note\'s refusal)', 'addInternalNote', new ReplyNotAllowedError()],
  ] as const)('throws for %s refused with %s: a body Tasuke composed that is not one is a bug, retried and then given up, with its code only', async (_, __, method, error) => {
    await expect(writerAnswering(error).writer[method](write)).rejects.toThrow(new RegExp(`${error.code}$`));
  });
});
