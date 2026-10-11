import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../domain/ticketing.errors.js';
import type { ApplyReplyDeliveredEffects } from '../../../application/apply-reply-delivered-effects.js';
import { DELIVER_REPLY_RETRY_POLICY } from '../../../application/deliver-reply.js';
import type { DeliverReply } from '../../../application/deliver-reply.js';
import { DELIVER_REPLY_TASK } from '../../../application/reply-delivery-task.js';
import { DeliverReplyTaskHandler } from '../deliver-reply.task-handler.js';
import { NotConfiguredReplyChannel } from '../not-configured-reply-channel.js';
import { ReplyDeliveredHandler } from '../reply-delivered.handler.js';

const MESSAGE = '00000000-0000-7000-8000-0000000000d9';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

afterEach(() => vi.restoreAllMocks());

describe('DeliverReplyTaskHandler (the scheduler task of a reply)', () => {
  const run = (payload: Record<string, unknown>, attempt = 2) => ({ id: 't-1', type: DELIVER_REPLY_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: new Date() });

  it('is the handler of ticketing.deliver-reply, with the delivery policy of ADR-0048 §9', () => {
    const handler = new DeliverReplyTaskHandler({ execute: vi.fn() } as unknown as DeliverReply);
    expect(handler.type).toBe(DELIVER_REPLY_TASK);
    expect(handler.retry).toBe(DELIVER_REPLY_RETRY_POLICY);
  });

  it('runs DeliverReply for the message of the task, in its tenant, with the attempt, and answers what it answered', async () => {
    const execute = vi.fn().mockResolvedValue(TaskOutcome.retry());
    const handler = new DeliverReplyTaskHandler({ execute } as unknown as DeliverReply);

    expect(await handler.handle(run({ messageId: MESSAGE.toUpperCase() }))).toEqual({ kind: 'RETRY' });
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, messageId: MESSAGE, attempt: 2 });
  });

  it.each([[{}], [{ messageId: 'jane@acme.example.com' }], [{ messageId: MESSAGE, extra: 1 }]])('fails for good a task whose payload is not a message id: %j', async (payload) => {
    const handler = new DeliverReplyTaskHandler({ execute: vi.fn() } as unknown as DeliverReply);
    await expect(handler.handle(run(payload))).rejects.toThrow(PermanentHandlerError);
  });
});

describe('ReplyDeliveredHandler (golden rule 4: the effects follow ReplyDelivered)', () => {
  const event = (payload: Record<string, unknown>): EventEnvelope => ({
    id: 'e-1',
    type: 'ticketing.reply-delivered',
    schemaVersion: 1,
    occurredAt: new Date('2026-06-01T12:05:00.000Z'),
    aggregateType: 'Message',
    aggregateId: MESSAGE,
    aggregateVersion: 3,
    tenantId: TEST_TENANT_ID,
    productId: PRODUCT,
    actor: { type: 'SYSTEM', id: 'reply-delivery' },
    correlationId: 'c-1',
    causationId: 'c-1',
    payload,
  });
  const payload = { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: AGENT };

  it('is a named consumer of ticketing.reply-delivered only', () => {
    const handler = new ReplyDeliveredHandler({ execute: vi.fn() } as unknown as ApplyReplyDeliveredEffects);
    expect(handler.consumer).toBe('ticketing-reply-delivered-effects');
    expect(handler.eventTypes).toEqual(['ticketing.reply-delivered']);
  });

  it('applies the effects at the instant of the event', async () => {
    const execute = vi.fn().mockResolvedValue(Ok({ applied: true }));
    await new ReplyDeliveredHandler({ execute } as unknown as ApplyReplyDeliveredEffects).handle(event(payload));
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, ticketId: TICKET, messageId: MESSAGE, deliveredAt: new Date('2026-06-01T12:05:00.000Z') });
  });

  it('fails for good a payload that breaks its contract, and an unknown ticket (no retry can find it)', async () => {
    const handler = new ReplyDeliveredHandler({ execute: vi.fn().mockResolvedValue(Err(new TicketNotFoundError())) } as unknown as ApplyReplyDeliveredEffects);
    await expect(handler.handle(event({ ...payload, body: 'x' }))).rejects.toThrow(PermanentHandlerError);
    await expect(handler.handle(event(payload))).rejects.toThrow(PermanentHandlerError);
  });
});

describe('NotConfiguredReplyChannel (until a mailbox exists, SP-4)', () => {
  it('keeps every reply waiting, without spending its attempts, and says why in the log without any personal data', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
    const outcome = await new NotConfiguredReplyChannel(clock).deliver({
      deliveryId: MESSAGE,
      ticketId: TICKET,
      ticketNumber: 'IBU-1',
      productId: PRODUCT,
      source: 'EMAIL',
      customerSubject: 'Card',
      body: 'Refunded',
      signature: null,
      senderName: 'Ada · Acme',
      to: { displayName: 'Jane Doe', email: 'jane@acme.example.com' },
      previousAttemptUncertain: false,
    });

    expect(outcome).toEqual({ kind: 'UNAVAILABLE', until: new Date('2026-06-01T12:01:00.000Z') });
    expect(warn).toHaveBeenCalledWith(`reply_channel_not_configured messageId=${MESSAGE} productId=${PRODUCT}`);
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/jane|Refunded|Ada/);
  });
});
