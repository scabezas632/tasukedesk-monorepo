import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import type { TicketSource } from '../../domain/ticket-vocabulary.js';
import { DELIVER_REPLY_RETRY_POLICY, DeliverReply, REPLY_DELIVERY_ATTEMPTS, UNAVAILABLE_CHANNEL_WAIT_MS } from '../deliver-reply.js';
import { REPLIES_FAILED, REPLIES_SENT, REPLY_DELIVERY_DELAY, REPLY_TRANSIENT_FAILURES, REPLY_WAITS_FOR_CHANNEL } from '../reply-delivery.metrics.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

describe('DeliverReply (the delivery task of a reply: ADR-0008, ADR-0048 §9, golden rules 1, 2 and 4)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let channel: FakeCustomerReplyChannel;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let deliver: DeliverReply;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const adaCtx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
  const run = (messageId: string, attempt = 1) => deliver.execute({ tenantId: TEST_TENANT_ID, messageId, attempt });

  let sequence = 1041;
  const openTicket = async (source: TicketSource): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
          subject: 'Duplicate charge on my card',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    return opened.id;
  };
  const scheduledReply = async (body = 'Refunded'): Promise<string> => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body, signature: 'Ada · Acme', senderName: 'Ada · Acme', sendAt: clock.now() }, adaCtx()));
    expectOk(await messages.save(reply));
    messages.outbox.length = 0;
    return reply.id;
  };
  const statusOf = async (messageId: string) => (await messages.findById(messageId)).unwrap().toSnapshot().reply;

  beforeEach(async () => {
    sequence = 1041;
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    channel = new FakeCustomerReplyChannel();
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    deliver = new DeliverReply({ tickets, messages, channel, contexts, logger, metrics });
    ticketId = await openTicket('EMAIL');
  });

  it('allows four attempts of the channel, 1, 5 and 15 minutes apart, and one more run only to close a reply whose last attempt died (ADR-0048 §9)', () => {
    expect(REPLY_DELIVERY_ATTEMPTS).toBe(4);
    expect(DELIVER_REPLY_RETRY_POLICY).toEqual({ maxAttempts: 5, delaysMs: [60_000, 300_000, 900_000, 0] });
  });

  it('claims the reply (SENDING) before handing it to the channel, then marks it SENT and records ReplyDelivered', async () => {
    const messageId = await scheduledReply();
    let statusWhenHanded: string | undefined;
    channel.deliver = async (reply) => {
      statusWhenHanded = (await statusOf(reply.deliveryId))?.status;
      return { kind: 'SENT' };
    };

    expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });

    expect(statusWhenHanded).toBe('SENDING');
    expect(await statusOf(messageId)).toMatchObject({ status: 'SENT', sentAt: clock.now() });
    expect(messages.outbox.map((event) => [event.type, event.actor])).toEqual([['ticketing.reply-delivered', expect.objectContaining({ type: 'SYSTEM' })]]);
  });

  it('hands the channel the reply being delivered and nothing else of the thread (golden rule 2), with a delivery id that is the message id', async () => {
    const note = expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'INTERNAL: customer is difficult' }, adaCtx()));
    expectOk(await messages.save(note));
    const messageId = await scheduledReply('Refunded, sorry for the trouble');

    await run(messageId);

    expect(channel.handed).toEqual([
      {
        deliveryId: messageId,
        ticketId,
        ticketNumber: 'IBU-1042',
        productId: PRODUCT,
        source: 'EMAIL',
        customerSubject: 'Duplicate charge on my card',
        body: 'Refunded, sorry for the trouble',
        bodyFormat: 'PLAIN',
        signature: 'Ada · Acme',
        signatureImages: [],
        senderName: 'Ada · Acme',
        to: { displayName: 'Jane Doe', email: 'jane@acme.example.com' },
        attachments: [],
        sendNumber: 1,
        previousAttemptUncertain: false,
      },
    ]);
    expect(JSON.stringify(channel.handed)).not.toContain('INTERNAL');
  });

  // ADR-0110 §2: an internal request is answered in the panel, never by e-mail.
  it.each<TicketSource>(['WEB', 'API', 'INTERNAL'])('delivers a reply on a %s ticket without any external send: the customer reads it where they wrote', async (source) => {
    ticketId = await openTicket(source);
    const messageId = await scheduledReply();

    expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });

    expect(channel.handed).toEqual([]);
    expect((await statusOf(messageId))?.status).toBe('SENT');
    expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-delivered']);
  });

  it.each(['CANCELLED', 'SENT', 'FAILED'] as const)('does nothing for a reply that is already %s: a task that runs again never sends twice', async (status) => {
    const messageId = await scheduledReply();
    const message = (await messages.findById(messageId)).unwrap();
    if (status === 'CANCELLED') expectOk(message.cancelDelivery(ADA, adaCtx()));
    else expectOk(message.startSending());
    if (status === 'SENT') expectOk(message.markDelivered(adaCtx()));
    if (status === 'FAILED') expectOk(message.markFailed('MESSAGE_REJECTED', adaCtx()));
    expectOk(await messages.save(message));
    messages.outbox.length = 0;

    expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed).toEqual([]);
    expect(messages.outbox).toEqual([]);
  });

  it('completes a task whose message no longer exists, and says so without any personal data', async () => {
    expect(await run('00000000-0000-7000-8000-000000000999')).toEqual({ kind: 'COMPLETED' });
    expect(logger.warnings).toEqual([{ event: 'reply_delivery_message_missing', fields: { messageId: '00000000-0000-7000-8000-000000000999' } }]);
  });

  it('loses the race to a cancel cleanly: the claim fails on the version, the fresh read is CANCELLED, nothing is sent', async () => {
    const messageId = await scheduledReply();
    const save = messages.save.bind(messages);
    let raced = false;
    messages.save = async (message) => {
      if (!raced) {
        raced = true;
        const winner = (await messages.findById(messageId)).unwrap();
        expectOk(winner.cancelDelivery(ADA, adaCtx()));
        expectOk(await save(winner));
        return Err(new ConcurrencyError('Message', messageId));
      }
      return save(message);
    };

    expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed).toEqual([]);
    expect((await statusOf(messageId))?.status).toBe('CANCELLED');
  });

  describe('when the channel fails', () => {
    it('retries a transient failure, at the instant the provider asked for when it did, keeping the reply SENDING', async () => {
      const messageId = await scheduledReply();
      const retryAt = new Date(clock.now().getTime() + 90_000);
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'TRANSIENT_FAILURE', retryAt });

      expect(await run(messageId, 1)).toEqual({ kind: 'RETRY' });
      expect(await run(messageId, 2)).toEqual({ kind: 'RETRY', at: retryAt });
      expect((await statusOf(messageId))?.status).toBe('SENDING');
    });

    it('tells the channel that an earlier attempt may have left, so it looks before sending again', async () => {
      const messageId = await scheduledReply();
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'SENT' });

      await run(messageId, 1);
      await run(messageId, 2);

      expect(channel.handed.map((reply) => reply.previousAttemptUncertain)).toEqual([false, true]);
      expect((await statusOf(messageId))?.status).toBe('SENT');
    });

    it('hands the channel the send number of the reply, so a resend is told apart from the send that failed (ADR-0061 §3)', async () => {
      const messageId = await scheduledReply();
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' }, { kind: 'SENT' });
      await run(messageId);
      const failed = (await messages.findById(messageId)).unwrap();
      expectOk(failed.resend(adaCtx()));
      expectOk(await messages.save(failed));

      await run(messageId);

      expect(channel.handed.map((reply) => reply.sendNumber)).toEqual([1, 2]);
    });

    it('treats a channel that threw as a transient failure', async () => {
      const messageId = await scheduledReply();
      channel.answer(Object.assign(new Error('socket hang up jane@acme.example.com'), { name: 'FetchError' }));

      expect(await run(messageId)).toEqual({ kind: 'RETRY' });
      expect(JSON.stringify(logger.lines())).not.toContain('jane@');
      expect(logger.warnings).toContainEqual({ event: 'reply_delivery_transient_failure', fields: { messageId, attempt: 1 } });
    });

    it('marks the reply FAILED and records ReplyFailed after the fourth failed attempt; no side effect follows', async () => {
      const messageId = await scheduledReply();
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'TRANSIENT_FAILURE' }, { kind: 'TRANSIENT_FAILURE' }, { kind: 'TRANSIENT_FAILURE' });

      for (const attempt of [1, 2, 3]) expect(await run(messageId, attempt)).toEqual({ kind: 'RETRY' });
      expect(await run(messageId, 4)).toEqual({ kind: 'COMPLETED' });

      expect(await statusOf(messageId)).toMatchObject({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
      expect(messages.outbox.map((event) => [event.type, event.payload['reason']])).toEqual([['ticketing.reply-failed', 'RETRIES_EXHAUSTED']]);
    });

    it('marks the reply FAILED at once on a permanent failure, with its reason', async () => {
      const messageId = await scheduledReply();
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });

      expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });
      expect(await statusOf(messageId)).toMatchObject({ status: 'FAILED', failureReason: 'RECIPIENT_REJECTED' });
    });

    it('closes, without calling the channel, a reply whose last allowed attempt died with its runner', async () => {
      const messageId = await scheduledReply();
      channel.answer({ kind: 'TRANSIENT_FAILURE' });
      await run(messageId, 1); // SENDING now

      expect(await run(messageId, REPLY_DELIVERY_ATTEMPTS + 1)).toEqual({ kind: 'COMPLETED' });

      expect(channel.handed).toHaveLength(1);
      expect(await statusOf(messageId)).toMatchObject({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED' });
    });

    it('makes a reply that waits for its channel visible: it says since when, warns once an hour (not once a poll), and forgets it once delivered', async () => {
      const messageId = await scheduledReply();
      const since = clock.now();
      channel.answer({ kind: 'UNAVAILABLE' }, { kind: 'UNAVAILABLE' }, { kind: 'UNAVAILABLE' }, { kind: 'SENT' });

      await run(messageId);
      clock.advance({ minutes: 1 });
      await run(messageId);
      clock.advance({ minutes: 60 });
      await run(messageId);

      expect(await statusOf(messageId)).toMatchObject({ status: 'SENDING', channelWaitSince: since });
      expect(logger.warnings.filter((line) => line.event === 'reply_delivery_waiting_for_channel')).toEqual([
        { event: 'reply_delivery_waiting_for_channel', fields: { messageId, waitingMinutes: 0 } },
        { event: 'reply_delivery_waiting_for_channel', fields: { messageId, waitingMinutes: 61 } },
      ]);

      await run(messageId);
      expect(await statusOf(messageId)).toMatchObject({ status: 'SENT', channelWaitSince: null });
    });

    it('waits without spending an attempt while the channel is unavailable (no mailbox, a disconnected one): it never burns into FAILED', async () => {
      const messageId = await scheduledReply();
      const until = new Date(clock.now().getTime() + 300_000);
      channel.answer({ kind: 'UNAVAILABLE', until }, { kind: 'UNAVAILABLE' });

      expect(await run(messageId, 1)).toEqual({ kind: 'DEFERRED', until });
      expect(await run(messageId, REPLY_DELIVERY_ATTEMPTS)).toEqual({ kind: 'DEFERRED', until: new Date(clock.now().getTime() + UNAVAILABLE_CHANNEL_WAIT_MS) });
      expect((await statusOf(messageId))?.status).toBe('SENDING');
    });
  });

  describe('metrics (SP-14): by channel and reason, never an id', () => {
    it('counts a reply sent by e-mail and observes how long after it was due it left', async () => {
      const messageId = await scheduledReply();
      clock.advance({ seconds: 42 });
      await run(messageId);

      expect(metrics.count(REPLIES_SENT, { channel: 'EMAIL' })).toBe(1);
      expect(metrics.observed(REPLY_DELIVERY_DELAY, { channel: 'EMAIL' })).toEqual([42]);
      expect(metrics.seriesKeys().join()).not.toContain(messageId);
    });

    it('counts a reply of a ticket without an outbound channel as delivered in the app', async () => {
      ticketId = await openTicket('WEB');
      await run(await scheduledReply());
      expect(metrics.count(REPLIES_SENT, { channel: 'IN_APP' })).toBe(1);
      expect(metrics.count(REPLIES_SENT, { channel: 'EMAIL' })).toBe(0);
    });

    it('counts a failed reply by its reason, a transient failure, and a wait for the channel', async () => {
      const rejected = await scheduledReply();
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
      await run(rejected);
      const flaky = await scheduledReply();
      channel.answer({ kind: 'TRANSIENT_FAILURE' }, { kind: 'UNAVAILABLE' });
      await run(flaky, 1);
      await run(flaky, 2);
      await run(flaky, REPLY_DELIVERY_ATTEMPTS + 1);

      expect(metrics.count(REPLIES_FAILED, { reason: 'RECIPIENT_REJECTED' })).toBe(1);
      expect(metrics.count(REPLIES_FAILED, { reason: 'RETRIES_EXHAUSTED' })).toBe(1);
      expect(metrics.count(REPLY_TRANSIENT_FAILURES, {})).toBe(1);
      expect(metrics.count(REPLY_WAITS_FOR_CHANNEL, {})).toBe(1);
      expect(metrics.count(REPLIES_SENT, { channel: 'EMAIL' })).toBe(0);
    });
  });
});
