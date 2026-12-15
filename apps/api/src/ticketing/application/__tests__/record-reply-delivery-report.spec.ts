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
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import type { MessageSnapshot } from '../../domain/message.js';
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

/** Counts the outermost units of work, so a test can tell which one a read ran in. */
class CountingUnitOfWork extends InMemoryUnitOfWork {
  runs = 0;
  private nesting = 0;

  override async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    if (this.nesting === 0) this.runs += 1;
    this.nesting += 1;
    try {
      return await super.run(work);
    } finally {
      this.nesting -= 1;
    }
  }
}

/**
 * Reads like a Mongo transaction with snapshot reads: inside one unit of work every read of a message sees it as it was at the first read, whatever was
 * committed since. `concurrently` lets another writer commit a change just before the next save, so that save loses the race on the version.
 */
class SnapshotMessageRepository extends InMemoryMessageRepository {
  /** The unit of work each read ran in. */
  readonly reads: number[] = [];
  private readonly snapshots = new Map<string, MessageSnapshot>();
  private concurrent: ((message: Message) => void) | undefined;

  constructor(private readonly unitOfWork: CountingUnitOfWork) {
    super();
  }

  concurrently(change: (message: Message) => void): void {
    this.concurrent = change;
  }

  /** The message as last committed, read outside any unit of work. */
  async committed(messageId: string): Promise<Message> {
    return (await super.findById(messageId)).unwrap();
  }

  override async findById(messageId: string): Promise<Option<Message>> {
    this.reads.push(this.unitOfWork.runs);
    const key = `${this.unitOfWork.runs}:${messageId}`;
    if (!this.snapshots.has(key)) {
      const found = await super.findById(messageId);
      if (found.isNone()) return None;
      this.snapshots.set(key, found.unwrap().toSnapshot());
    }
    return Some(Message.fromSnapshot(this.snapshots.get(key) as MessageSnapshot));
  }

  override async save(message: Message): Promise<Result<void, ConcurrencyError>> {
    const change = this.concurrent;
    this.concurrent = undefined;
    if (change !== undefined) {
      const winner = (await super.findById(message.id)).unwrap();
      change(winner);
      await super.save(winner);
    }
    return super.save(message);
  }
}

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

  it('never touches the e-mail of an agent that was stored as a delivered reply: its bounce or delay is a no-op (ADR-0150 §2)', async () => {
    const email = { messageId: 'ada-own@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    const fromAgent = expectOk(Message.agentEmailReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Done', email, senderName: 'Ada', deliveredCc: [] }, system()));
    expectOk(await messages.saveReceived(fromAgent));
    messages.outbox.length = 0;

    expect(expectOk(await record.execute(bounce({ messageId: fromAgent.id })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_AN_EMAIL_REPLY' });
    expect(expectOk(await record.execute(delay({ messageId: fromAgent.id })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_AN_EMAIL_REPLY' });

    expect((await reloaded(fromAgent.id)).toSnapshot().reply).toMatchObject({ status: 'SENT', failureReason: null, deliveryDelayedAt: null, bounceCode: null });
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

  // A lost race is decided again in a fresh unit of work: inside the same Mongo transaction a snapshot read would hand back the same stale version.
  it('decides again on a fresh read, in a new unit of work, after the save lost a race on the version', async () => {
    const unitOfWork = new CountingUnitOfWork();
    const snapshots = new SnapshotMessageRepository(unitOfWork);
    expectOk(await snapshots.save(Message.fromSnapshot({ ...(await reloaded()).toSnapshot(), version: 0 }))); // the same SENT reply, in the racing repository
    const racing = new RecordReplyDeliveryReport({ tickets, messages: snapshots, unitOfWork, contexts, logger });
    snapshots.concurrently((reply) => reply.noteDeliveryDelayed(clock.now(), 1));

    expect(expectOk(await racing.execute(bounce()))).toEqual({ kind: 'BOUNCED', ticketId, messageId: replyId });

    expect(snapshots.reads).toEqual([1, 2]);
    expect((await snapshots.committed(replyId)).toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' });
    expect(snapshots.outbox.map((event) => event.type)).toEqual(['ticketing.reply-bounced']);
  });

  // ADR-0061 §3: a resend keeps the reply an e-mail reply, whether the channel said a new Message-ID for the next send or kept the first one.
  it.each<[string, { emailMessageId?: string }]>([
    ['with a new Message-ID', { emailMessageId: 'IBU-1.abc-2@acme.example.com' }],
    ['without a new Message-ID', {}],
  ])('records a bounce of the second send of a resent reply (%s)', async (_, delivered) => {
    expectOk(await record.execute(bounce()));
    const resent = await reloaded();
    expectOk(resent.resend(system()));
    expectOk(resent.startSending());
    expectOk(resent.markDelivered(system(), delivered));
    expectOk(await messages.save(resent));
    messages.outbox.length = 0;

    expect(expectOk(await record.execute(bounce({ sendNumber: 2, bounceCode: 'MAILBOX_FULL' })))).toEqual({ kind: 'BOUNCED', ticketId, messageId: replyId });

    expect((await reloaded()).toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'MAILBOX_FULL', sendNumber: 2 });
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
