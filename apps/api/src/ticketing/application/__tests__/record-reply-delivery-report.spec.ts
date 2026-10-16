import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { ReplyNotAllowedError } from '../../domain/ticketing.errors.js';
import { RecordReplyDeliveryReport } from '../record-reply-delivery-report.js';
import type { RecordReplyDeliveryReportCommand } from '../record-reply-delivery-report.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FIRST = '00000000-0000-7000-8000-0000000000d8';
const UNKNOWN = '00000000-0000-7000-8000-0000000000d9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const JANE_ADDRESS = 'jane@acme.example.com';

const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-delivery-report' };

describe('RecordReplyDeliveryReport (ADR-0061 §4: what a delivery report of the e-mail channel does to a reply)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let logger: FakeAppLogger;
  let record: RecordReplyDeliveryReport;
  let ticketId: string;
  let replyId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const bounce = (overrides: Partial<RecordReplyDeliveryReportCommand> = {}): RecordReplyDeliveryReportCommand =>
    ({ actor: SYSTEM, messageId: replyId, sendNumber: 1, outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT', recipientMatchesTo: true, ...overrides });
  const delay = (overrides: Partial<RecordReplyDeliveryReportCommand> = {}): RecordReplyDeliveryReportCommand =>
    ({ actor: SYSTEM, messageId: replyId, sendNumber: 1, outcome: 'DELAYED', recipientMatchesTo: true, ...overrides }) as RecordReplyDeliveryReportCommand;
  const reloaded = async (id = replyId): Promise<Message> => (await messages.findById(id)).unwrap();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    logger = new FakeAppLogger();
    record = new RecordReplyDeliveryReport({ tickets, messages, unitOfWork: new InMemoryUnitOfWork(), contexts, logger });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: JANE_ADDRESS, companyId: null },
          firstMessageId: FIRST,
          firstMessageBody: 'Help',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    replyId = await sentReply({ emailMessageId: 'IBU-1.abc@acme.example.com' });
  });

  /** A reply of the ticket that left (SENT): by e-mail when the channel said its Message-ID, in the app otherwise. Saved, its events cleared. */
  const sentReply = async (delivered: { emailMessageId?: string } = {}): Promise<string> => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Your refund is on its way', signature: null, senderName: 'Ada · Acme', sendAt: clock.now() }, system()));
    expectOk(reply.startSending());
    expectOk(reply.markDelivered(system(), delivered));
    expectOk(await messages.save(reply));
    messages.outbox.length = 0;
    return reply.id;
  };

  it('fails a bounced reply with the reason BOUNCED and records ReplyBounced with the ticket, the author and the contact by id', async () => {
    expect(expectOk(await record.execute(bounce({ bounceCode: 'MAILBOX_FULL' })))).toEqual({ kind: 'BOUNCED', ticketId, messageId: replyId });

    expect((await reloaded()).toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'MAILBOX_FULL' });
    expect(messages.outbox.map((event) => [event.type, event.payload, event.actor])).toEqual([
      ['ticketing.reply-bounced', { ticketId, productId: PRODUCT, messageId: replyId, authorId: ADA, contactId: JANE, reason: 'MAILBOX_FULL' }, { type: 'SYSTEM', id: 'email-delivery-report' }],
    ]);
  });

  it('notes a delay on a reply that stays SENT, at the instant the report arrived, without an event', async () => {
    clock.advance({ minutes: 240 });
    expect(expectOk(await record.execute(delay()))).toEqual({ kind: 'DELAYED', ticketId, messageId: replyId });

    expect((await reloaded()).toSnapshot().reply).toMatchObject({ status: 'SENT', deliveryDelayedAt: clock.now() });
    expect(messages.outbox).toEqual([]);
  });

  it('answers a typed no-op for a report that changes nothing, and changes nothing', async () => {
    const note = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'internal' }, system()));
    expectOk(await messages.save(note));
    const customerMessage = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: 'Thanks', email: { messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] } }, system()));
    expectOk(await messages.save(customerMessage));
    const inApp = await sentReply();
    messages.outbox.length = 0;

    expect(expectOk(await record.execute(bounce({ messageId: UNKNOWN })))).toEqual({ kind: 'SKIPPED', reason: 'UNKNOWN_REPLY' });
    expect(expectOk(await record.execute(bounce({ messageId: 'not-an-id' })))).toEqual({ kind: 'SKIPPED', reason: 'UNKNOWN_REPLY' });
    expect(expectOk(await record.execute(bounce({ messageId: customerMessage.id })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_AN_EMAIL_REPLY' });
    expect(expectOk(await record.execute(bounce({ messageId: note.id })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_AN_EMAIL_REPLY' });
    expect(expectOk(await record.execute(bounce({ messageId: inApp })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_AN_EMAIL_REPLY' });
    expect(expectOk(await record.execute(bounce({ sendNumber: 2 })))).toEqual({ kind: 'SKIPPED', reason: 'STALE_SEND' });
    expect(expectOk(await record.execute(delay({ sendNumber: 0 })))).toEqual({ kind: 'SKIPPED', reason: 'STALE_SEND' });
    // ADR-0061 §1: only the block of the reply's `To` counts; a copy that bounced does not change a reply the customer received.
    expect(expectOk(await record.execute(bounce({ recipientMatchesTo: false })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_PRIMARY_RECIPIENT' });

    expect((await reloaded()).toSnapshot().reply).toMatchObject({ status: 'SENT', failureReason: null, deliveryDelayedAt: null, bounceCode: null });
    expect(messages.outbox).toEqual([]);
  });

  it('is idempotent: the same bounce twice fails the reply once (ADR-0061 §3)', async () => {
    expectOk(await record.execute(bounce()));
    const version = (await reloaded()).version;

    expect(expectOk(await record.execute(bounce({ bounceCode: 'OTHER' })))).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_FAILED' });
    expect(expectOk(await record.execute(delay()))).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_FAILED' });
    expect((await reloaded()).version).toBe(version);
    expect((await reloaded()).toSnapshot().reply?.bounceCode).toBe('UNKNOWN_RECIPIENT');
    expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-bounced']);
  });

  // Golden rule 3: a delivery report is the system's command, never an agent's, a customer's or a product's.
  it.each<[string, ActorRef]>([
    ['an agent', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [TEAM] }],
    ['the customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false }],
    ['a product service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: FIRST, scopes: ['tickets:create'] }],
  ])('refuses %s', async (_, actor) => {
    expectErr(await record.execute(bounce({ actor })), ReplyNotAllowedError);
    expect((await reloaded()).deliveryStatus).toBe('SENT');
    expect(messages.outbox).toEqual([]);
  });

  // Golden rule 7: the log says which reply and what happened, by ids and closed sets; never an address.
  it('logs ids and the outcome only', async () => {
    await record.execute(bounce());
    await record.execute(bounce({ recipientMatchesTo: false }));

    expect(logger.lines()).toEqual([
      { event: 'reply_delivery_report', fields: { messageId: replyId, ticketId, outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' } },
      { event: 'reply_delivery_report', fields: { messageId: replyId, ticketId, outcome: 'SKIPPED', reason: 'NOT_PRIMARY_RECIPIENT' } },
    ]);
    expect(JSON.stringify(logger.lines())).not.toContain(JANE_ADDRESS);
  });
});
