import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import { InvalidMessageDataError, ReplyDeliveryStateError } from '../ticketing.errors.js';

const FROM_TICKET = '00000000-0000-7000-8000-0000000000a1';
const TO_TICKET = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const FILE_COPY = '00000000-0000-7000-8000-0000000000f2';
const WRITTEN = new Date('2026-11-10T09:30:00.000Z');
const MOVED_AT = new Date('2026-11-14T12:00:00.000Z');

const ids = new FakeIdGenerator(); // one sequence for every context: a copy never takes the id of its source
const contextAt = (instant: Date): DomainContext => new DefaultDomainContextFactory(new FakeClock(instant), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const written = (): DomainContext => contextAt(WRITTEN);
const moving = (): DomainContext => contextAt(MOVED_AT);

const email = { messageId: 'abc123@mail.customer.example.com', senderAuthenticated: true, quoteStart: 12, truncated: false, rejectedAttachments: [] };
const customerMail = (): Message => Message.fromSnapshot(expectOk(Message.customerMessage({ ticketId: FROM_TICKET, productId: PRODUCT, contactId: CONTACT, body: 'It fails\n> quoted', email, attachmentIds: [FILE] }, written())).toSnapshot());
const reply = (): Message => Message.fromSnapshot(expectOk(Message.scheduleReply({ ticketId: FROM_TICKET, productId: PRODUCT, agentId: AGENT, body: 'See ![the screen](attachment:' + FILE + ')', bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ada', sendAt: WRITTEN, attachmentIds: [FILE] }, written())).toSnapshot());
const sent = (): Message => {
  const message = reply();
  expectOk(message.startSending());
  expectOk(message.markDelivered(written(), { emailMessageId: 'reply-1@desk.example.com' }));
  return Message.fromSnapshot(message.toSnapshot());
};
const note = (): Message => Message.fromSnapshot(expectOk(Message.internalNote({ ticketId: FROM_TICKET, productId: PRODUCT, agentId: AGENT, body: 'Customer is on the legacy plan' }, written())).toSnapshot());

// ADR-0095 §4 «Mensajes»: a copy is no new message and no delivery. It keeps the author, the visibility and the instant, says where it was copied from,
// records no event, never schedules or delivers anything (golden rules 1 and 4), and drops the e-mail Message-ID, which names a single message.
describe('Message.copyOf (a message of a moved ticket, copied into the new one, ADR-0095 §4)', () => {
  it('keeps the author, the visibility, the body and the original instant, and says which message of which ticket it copies', () => {
    const source = customerMail();
    const copy = expectOk(Message.copyOf(source, { ticketId: TO_TICKET, attachmentIds: [FILE_COPY] }, moving()));
    expect(copy.id).not.toBe(source.id);
    expect(copy.toSnapshot()).toEqual({
      id: copy.id,
      version: 0,
      ticketId: TO_TICKET,
      visibility: 'PUBLIC',
      author: { type: 'CONTACT', id: CONTACT },
      body: 'It fails\n> quoted',
      bodyFormat: 'PLAIN',
      createdAt: WRITTEN,
      reply: null,
      attachmentIds: [FILE_COPY],
      copiedFrom: { ticketId: FROM_TICKET, messageId: source.id },
    });
    expect(copy.copiedFrom).toEqual({ ticketId: FROM_TICKET, messageId: source.id });
  });

  it('records no event: no handler of a new message reacts, nothing reaches an integration', () => {
    for (const source of [customerMail(), sent(), note()]) expect(expectOk(Message.copyOf(source, { ticketId: TO_TICKET, attachmentIds: source.attachmentIds.map(() => FILE_COPY) }, moving())).peekEvents()).toEqual([]);
  });

  it('drops the e-mail Message-ID: it names one message, and the copy is not that message', () => {
    const copy = expectOk(Message.copyOf(customerMail(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY] }, moving()));
    expect(copy.emailMessageId).toBeUndefined();
    expect(copy.toSnapshot()).not.toHaveProperty('email');
  });

  it('copies a delivered reply with no delivery of its own: never scheduled, never sent again, never a first response (golden rule 4)', () => {
    const copy = expectOk(Message.copyOf(sent(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY] }, moving()));
    expect(copy.toSnapshot()).toMatchObject({ visibility: 'PUBLIC', author: { type: 'AGENT', id: AGENT }, createdAt: WRITTEN, reply: null });
    expect(copy.deliveryStatus).toBeUndefined();
    expectErr(copy.startSending(), ReplyDeliveryStateError);
    expect(copy.emailMessageId).toBeUndefined();
  });

  it('points the references of a MARKDOWN body to the copies of its files', () => {
    const copy = expectOk(Message.copyOf(sent(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY] }, moving()));
    expect(copy.toSnapshot()).toMatchObject({ bodyFormat: 'MARKDOWN', body: `See ![the screen](attachment:${FILE_COPY})`, attachmentIds: [FILE_COPY] });
  });

  it('keeps an internal note internal, by its agent (golden rule 2)', () => {
    const source = note();
    const copy = expectOk(Message.copyOf(source, { ticketId: TO_TICKET }, moving()));
    expect(copy.toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: 'Customer is on the legacy plan', createdAt: WRITTEN, copiedFrom: { ticketId: FROM_TICKET, messageId: source.id } });
  });

  it('takes the id it is given', () => {
    const id = '00000000-0000-7000-8000-0000000000d7';
    expect(expectOk(Message.copyOf(note(), { ticketId: TO_TICKET, id }, moving())).id).toBe(id);
  });

  it('keeps the copied-from link through a snapshot, as a copy', () => {
    const copy = expectOk(Message.copyOf(note(), { ticketId: TO_TICKET }, moving()));
    const snapshot = copy.toSnapshot();
    (snapshot.copiedFrom as { ticketId: string }).ticketId = 'tampered';
    expect(Message.fromSnapshot(copy.toSnapshot()).copiedFrom).toEqual({ ticketId: FROM_TICKET, messageId: copy.copiedFrom?.messageId });
  });

  it('a message written here was copied from nothing', () => {
    expect(note().copiedFrom).toBeUndefined();
    expect(note().toSnapshot()).not.toHaveProperty('copiedFrom');
  });

  it.each([
    ['a reply the customer never received (SCHEDULED)', () => reply()],
    [
      'a reply that failed',
      () => {
        const failed = reply();
        expectOk(failed.startSending());
        expectOk(failed.markFailed('RETRIES_EXHAUSTED', written()));
        return failed;
      },
    ],
  ])('refuses %s: only what left is part of the public conversation', (_, source) => {
    expect(expectErr(Message.copyOf(source(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY] }, moving()), InvalidMessageDataError).field).toBe('copiedFrom');
  });

  it.each([
    ['into the ticket it is already in', { ticketId: FROM_TICKET, attachmentIds: [FILE_COPY] }, 'ticketId'],
    ['into a ticket that is not an id', { ticketId: 'IBU-1043', attachmentIds: [FILE_COPY] }, 'ticketId'],
    ['with fewer copies than the message has files', { ticketId: TO_TICKET, attachmentIds: [] }, 'attachmentIds'],
    ['with the same copy twice', { ticketId: TO_TICKET, attachmentIds: [FILE_COPY, FILE_COPY] }, 'attachmentIds'],
    ['with an id that is not one', { ticketId: TO_TICKET, attachmentIds: [FILE_COPY], id: 'm-1' }, 'messageId'],
  ] as const)('refuses a copy %s', (_, input, field) => {
    expect(expectErr(Message.copyOf(customerMail(), input, moving()), InvalidMessageDataError).field).toBe(field);
  });
});

// T1 review advisory: a source with TWO files whose copies repeat an id must be refused, not mapped onto one copy.
describe('Message.copyOf with several files (ADR-0095 §4)', () => {
  const SECOND_FILE = '00000000-0000-7000-8000-0000000000f3';
  const SECOND_COPY = '00000000-0000-7000-8000-0000000000f4';
  const twoFiles = (): Message =>
    Message.fromSnapshot(expectOk(Message.customerMessage({ ticketId: FROM_TICKET, productId: PRODUCT, contactId: CONTACT, body: 'Two screenshots', attachmentIds: [FILE, SECOND_FILE] }, written())).toSnapshot());

  it('refuses a duplicated copy id for a source with two files, writing no copy', () => {
    expect(expectErr(Message.copyOf(twoFiles(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY, FILE_COPY] }, moving()), InvalidMessageDataError).field).toBe('attachmentIds');
  });

  it('refuses a copy id that is one of the source files', () => {
    expect(expectErr(Message.copyOf(twoFiles(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY, FILE] }, moving()), InvalidMessageDataError).field).toBe('attachmentIds');
  });

  it('maps each file to its own copy, in order', () => {
    expect(expectOk(Message.copyOf(twoFiles(), { ticketId: TO_TICKET, attachmentIds: [FILE_COPY, SECOND_COPY] }, moving())).attachmentIds).toEqual([FILE_COPY, SECOND_COPY]);
  });
});

// ADR-0095 §4 «Motivo»: the reason of a move is an internal note of the agent in each ticket; the move's own event names both, so the note announces nothing.
describe('Message.moveReasonNote (ADR-0095 §4, §8)', () => {
  const NOTE_ID = '00000000-0000-7000-8000-0000000000a9';

  it('is an INTERNAL plain note of the agent, at the instant of the move, with the id the use case gave it, and records no event', () => {
    const reason = expectOk(Message.moveReasonNote({ id: NOTE_ID, ticketId: TO_TICKET, agentId: AGENT, body: 'Wrong product: this is billing' }, moving()));
    expect(reason.toSnapshot()).toEqual({
      id: NOTE_ID,
      version: 0,
      ticketId: TO_TICKET,
      visibility: 'INTERNAL',
      author: { type: 'AGENT', id: AGENT },
      body: 'Wrong product: this is billing',
      bodyFormat: 'PLAIN',
      createdAt: MOVED_AT,
      reply: null,
      attachmentIds: [],
    });
    expect(reason.peekEvents()).toEqual([]);
  });

  it.each([
    ['an empty reason', { body: '   ' }, 'body'],
    ['a reason longer than 2000 characters', { body: 'x'.repeat(2001) }, 'body'],
    ['an id that is not one', { id: 'note-1' }, 'messageId'],
    ['an agent that is not an id', { agentId: 'ada' }, 'authorId'],
  ] as const)('refuses %s', (_, override, field) => {
    expect(expectErr(Message.moveReasonNote({ id: NOTE_ID, ticketId: TO_TICKET, agentId: AGENT, body: 'Wrong product', ...override }, moving()), InvalidMessageDataError).field).toBe(field);
  });

  it('accepts exactly 2000 characters', () => {
    expect(Message.moveReasonNote({ id: NOTE_ID, ticketId: TO_TICKET, agentId: AGENT, body: 'x'.repeat(2000) }, moving()).isOk()).toBe(true);
  });
});
