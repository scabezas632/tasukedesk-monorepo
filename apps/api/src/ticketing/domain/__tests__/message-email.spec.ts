import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import type { EmailDetails } from '../message.js';
import { InvalidMessageDataError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE = '00000000-0000-7000-8000-0000000000b1';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-12T12:00:00.000Z')), new FakeIdGenerator());
const system = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
const email = (overrides: Partial<EmailDetails> = {}): EmailDetails => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], ...overrides });

describe('a message that came by e-mail (ADR-0048 §4, §6)', () => {
  it('keeps its Message-ID, whether its sender was authenticated, where the quote starts and the files it could not keep', () => {
    const body = 'Thanks!\n\nOn Monday, Ana wrote:\n> old';
    const details = email({ quoteStart: 9, senderAuthenticated: false, rejectedAttachments: [{ filename: 'setup.exe', size: 1200, reason: 'TYPE_NOT_ALLOWED' }] });
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body, email: details, attachmentIds: [FILE] }, system()));
    expect(message.toSnapshot()).toMatchObject({ body, email: details, attachmentIds: [FILE] });
    expect(message.emailMessageId).toBe('CAF00@mail.example.org');
    expect(message.pullEvents().map((event) => [event.type, event.payload])).toEqual([['ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, visibility: 'PUBLIC' }]]);
  });

  it('opens a ticket with the same details, and with only files and no text', () => {
    const opening = expectOk(Message.openingMessage({ id: MESSAGE, ticketId: TICKET, contactId: JANE, body: '', email: email(), attachmentIds: [FILE] }, system()));
    expect(opening.toSnapshot()).toMatchObject({ id: MESSAGE, body: '', email: email(), attachmentIds: [FILE] });
  });

  it('is stored on a discarded ticket without announcing itself (ADR-0035 §3: no notification)', () => {
    const stored = expectOk(Message.receivedOnDiscarded({ ticketId: TICKET, contactId: JANE, body: 'Hello?', email: email() }, system()));
    expect(stored.toSnapshot()).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT', id: JANE }, email: email() });
    expect(stored.pullEvents()).toEqual([]);
  });

  it.each<[string, Partial<EmailDetails>]>([
    ['a blank Message-ID', { messageId: '  ' }],
    ['a Message-ID with angle brackets or blanks', { messageId: '<a b@c>' }],
    ['a Message-ID over 998 characters', { messageId: `${'a'.repeat(999)}@b` }],
    ['a quote that starts past the end of the body', { quoteStart: 99 }],
    ['a negative quote start', { quoteStart: -1 }],
    ['a rejected file without a name', { rejectedAttachments: [{ filename: '', size: 1, reason: 'TOO_LARGE' }] }],
  ])('refuses %s', (_, overrides) => {
    expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'Hi', email: email(overrides) }, system()), InvalidMessageDataError).field).toBe('email');
  });

  it('a message of the panel or the widget carries no e-mail details', () => {
    expect(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'Hi' }, system())).toSnapshot().email).toBeUndefined();
  });

  it('a delivered reply keeps the Message-ID it left with, so the customer\'s answer threads back by it', () => {
    const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: JANE, tenantAdmin: false, memberships: [], teamIds: [] } });
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: JANE, body: 'Done', signature: null, senderName: 'Ada', sendAt: ctx.now }, ctx));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(system(), { emailMessageId: 'IBU-1.abc@acme.example.com' }));
    expect(reply.emailMessageId).toBe('IBU-1.abc@acme.example.com');
    expect(reply.toSnapshot().email).toEqual({ messageId: 'IBU-1.abc@acme.example.com', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] });
  });
});
