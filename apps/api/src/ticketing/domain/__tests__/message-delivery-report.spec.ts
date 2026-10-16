import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const asAgent = (): DomainContext => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } });
const asSystem = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-delivery-report' } });
const bounceOf = (sendNumber: number, code: 'UNKNOWN_RECIPIENT' | 'MAILBOX_FULL' = 'UNKNOWN_RECIPIENT') => ({ code, sendNumber, contactId: JANE });

/** A reply that left by e-mail and reached SENT, its effects applied (golden rule 4) and its events acknowledged. */
function sentReply(): Message {
  const message = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Your refund is on its way', signature: null, senderName: 'Ada · Acme', sendAt: clock.now() }, asAgent()));
  expectOk(message.startSending());
  expectOk(message.markDelivered(asSystem(), { emailMessageId: 'IBU-1.abc@acme.example.com' }));
  expect(message.takeDeliveryEffects(asSystem())).toBe(true);
  message.acknowledgeEvents(message.peekEvents());
  return message;
}

/** A SENT reply that failed in its first send and was resent and delivered again: its current send is the second. */
function sentOnSecondSend(): Message {
  const message = sentReply();
  expect(message.bounce(bounceOf(1), asSystem())).toEqual({ applied: true });
  expectOk(message.resend(asAgent()));
  expectOk(message.startSending());
  expectOk(message.markDelivered(asSystem()));
  message.acknowledgeEvents(message.peekEvents());
  return message;
}

describe('the delivery report of a SENT reply (ADR-0061 §3-5)', () => {
  describe('a bounce (SENT → FAILED with the reason BOUNCED)', () => {
    it('fails the reply of the current send, keeps the bounce code and records ReplyBounced with ids and the code only', () => {
      const message = sentReply();
      const sentAt = message.toSnapshot().reply?.sentAt;
      clock.advance({ minutes: 5 });

      expect(message.bounce(bounceOf(1, 'MAILBOX_FULL'), asSystem())).toEqual({ applied: true });

      expect(message.toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'BOUNCED', bounceCode: 'MAILBOX_FULL', sentAt });
      expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([
        ['ticketing.reply-bounced', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, authorId: ADA, contactId: JANE, reason: 'MAILBOX_FULL' }],
      ]);
    });

    // ADR-0061 §5: the effects of ReplyDelivered (the SLA first response, the move to WAITING_CUSTOMER) are never undone by a bounce.
    it('never undoes the effects its delivery applied', () => {
      const message = sentReply();
      const effectsAppliedAt = message.toSnapshot().reply?.effectsAppliedAt;
      message.bounce(bounceOf(1), asSystem());

      expect(effectsAppliedAt).toBeInstanceOf(Date);
      expect(message.toSnapshot().reply?.effectsAppliedAt).toEqual(effectsAppliedAt);
    });

    it('is a no-op for a reply that is already FAILED: the same report twice, or a reply that failed before it was sent', () => {
      const bounced = sentReply();
      bounced.bounce(bounceOf(1), asSystem());
      bounced.acknowledgeEvents(bounced.peekEvents());
      const before = bounced.toSnapshot();

      expect(bounced.bounce(bounceOf(1, 'MAILBOX_FULL'), asSystem())).toEqual({ applied: false, skipped: 'ALREADY_FAILED' });
      expect(bounced.toSnapshot()).toEqual(before);
      expect(bounced.peekEvents()).toEqual([]);

      const failed = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Hi', signature: null, senderName: 'Ada', sendAt: clock.now() }, asAgent()));
      expectOk(failed.startSending());
      expectOk(failed.markFailed('RETRIES_EXHAUSTED', asSystem()));
      expect(failed.bounce(bounceOf(1), asSystem())).toEqual({ applied: false, skipped: 'ALREADY_FAILED' });
      expect(failed.toSnapshot().reply).toMatchObject({ failureReason: 'RETRIES_EXHAUSTED', bounceCode: null });
    });

    it('is a no-op for a report of an earlier send: it never stands for the current one (ADR-0061 §3)', () => {
      const message = sentOnSecondSend();

      expect(message.bounce(bounceOf(1), asSystem())).toEqual({ applied: false, skipped: 'STALE_SEND' });
      expect(message.deliveryStatus).toBe('SENT');
      expect(message.peekEvents()).toEqual([]);
      expect(message.bounce(bounceOf(2), asSystem())).toEqual({ applied: true });
    });

    it('is a no-op for a reply that is not SENT yet, and for a message that is not a reply', () => {
      const scheduled = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Hi', signature: null, senderName: 'Ada', sendAt: clock.now() }, asAgent()));
      scheduled.acknowledgeEvents(scheduled.peekEvents());
      const note = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'internal' }, asAgent()));
      note.acknowledgeEvents(note.peekEvents());

      expect(scheduled.bounce(bounceOf(1), asSystem())).toEqual({ applied: false, skipped: 'NOT_SENT' });
      expect(scheduled.deliveryStatus).toBe('SCHEDULED');
      expect(note.bounce(bounceOf(1), asSystem())).toEqual({ applied: false, skipped: 'NOT_A_REPLY' });
      expect([...scheduled.peekEvents(), ...note.peekEvents()]).toEqual([]);
    });
  });

  describe('a delay (the reply stays SENT and only notes it, without an event)', () => {
    it('notes when the last report of a delay arrived', () => {
      const message = sentReply();
      const first = new Date('2026-06-01T13:00:00.000Z');
      const last = new Date('2026-06-01T17:00:00.000Z');

      expect(message.noteDeliveryDelayed(first, 1)).toEqual({ applied: true });
      expect(message.noteDeliveryDelayed(last, 1)).toEqual({ applied: true });

      expect(message.toSnapshot().reply).toMatchObject({ status: 'SENT', deliveryDelayedAt: last, failureReason: null, bounceCode: null });
      expect(message.peekEvents()).toEqual([]);
    });

    it('is a no-op for an earlier send, a FAILED reply and one that is not SENT', () => {
      const at = new Date('2026-06-01T13:00:00.000Z');
      const resent = sentOnSecondSend();
      const bounced = sentReply();
      bounced.bounce(bounceOf(1), asSystem());
      const scheduled = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Hi', signature: null, senderName: 'Ada', sendAt: clock.now() }, asAgent()));

      expect(resent.noteDeliveryDelayed(at, 1)).toEqual({ applied: false, skipped: 'STALE_SEND' });
      expect(bounced.noteDeliveryDelayed(at, 1)).toEqual({ applied: false, skipped: 'ALREADY_FAILED' });
      expect(scheduled.noteDeliveryDelayed(at, 1)).toEqual({ applied: false, skipped: 'NOT_SENT' });
      expect([resent, bounced, scheduled].map((message) => message.toSnapshot().reply?.deliveryDelayedAt)).toEqual([null, null, null]);
    });
  });

  describe('resending a bounced reply (FAILED → SCHEDULED, ADR-0061 §4-5)', () => {
    it('forgets the bounce code and the delay, and keeps the effects already applied so the next delivery does not apply them again', () => {
      const message = sentReply();
      message.noteDeliveryDelayed(new Date('2026-06-01T13:00:00.000Z'), 1);
      message.bounce(bounceOf(1), asSystem());
      const effectsAppliedAt = message.toSnapshot().reply?.effectsAppliedAt;

      expectOk(message.resend(asAgent()));

      expect(message.toSnapshot().reply).toMatchObject({ status: 'SCHEDULED', failureReason: null, bounceCode: null, deliveryDelayedAt: null, effectsAppliedAt, sendNumber: 2 });
      expectOk(message.startSending());
      expectOk(message.markDelivered(asSystem()));
      expect(message.takeDeliveryEffects(asSystem())).toBe(false);
    });
  });

  it('survives a round trip through its snapshot, and reads a reply stored before ADR-0061 as neither delayed nor bounced', () => {
    const message = sentReply();
    message.noteDeliveryDelayed(new Date('2026-06-01T13:00:00.000Z'), 1);
    message.bounce(bounceOf(1), asSystem());
    expect(Message.fromSnapshot(message.toSnapshot()).toSnapshot()).toEqual(message.toSnapshot());

    const snapshot = sentReply().toSnapshot();
    const older = { ...snapshot.reply!, deliveryDelayedAt: undefined, bounceCode: undefined } as unknown as NonNullable<typeof snapshot.reply>; // the fields did not exist
    expect(Message.fromSnapshot({ ...snapshot, reply: older }).toSnapshot().reply).toMatchObject({ deliveryDelayedAt: null, bounceCode: null });
  });
});
