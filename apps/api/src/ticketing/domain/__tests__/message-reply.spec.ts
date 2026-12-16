import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { DeliveryStatus, Message } from '../message.js';
import type { ScheduleReplyInput } from '../message.js';
import { InvalidMessageDataError, ReplyCancelNotAllowedError, ReplyDeliveryStateError, ReplyInCommonReplyError, ReplySendNowNotAllowedError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_BODY = 'Your card ending 4242 was refunded, jane@acme.example.com';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const asAgent = (agentId = ADA): DomainContext =>
  contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [], teamIds: [] }, correlationId: 'corr-1' });
const asSystem = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'reply-delivery' } });
const inSeconds = (seconds: number): Date => new Date(clock.now().getTime() + seconds * 1000);

const input = (overrides: Partial<ScheduleReplyInput> = {}): ScheduleReplyInput => ({
  ticketId: TICKET,
  productId: PRODUCT,
  agentId: ADA,
  body: SECRET_BODY,
  signature: 'Ada Lovelace · Acme',
  senderName: 'Ada Lovelace · Acme',
  sendAt: inSeconds(10),
  ...overrides,
});
const scheduled = (overrides: Partial<ScheduleReplyInput> = {}): Message => {
  const message = expectOk(Message.scheduleReply(input(overrides), asAgent()));
  message.acknowledgeEvents(message.peekEvents());
  return message;
};
const sending = (): Message => {
  const message = scheduled();
  expectOk(message.startSending());
  return message;
};
const types = (message: Message) => message.peekEvents().map((event) => event.type);

describe('a reply to the customer (ADR-0008, ADR-0048: a PUBLIC agent message with a delivery state)', () => {
  it('is created SCHEDULED, PUBLIC, written by the agent, with the signature and sender name kept apart from the body', () => {
    const message = expectOk(Message.scheduleReply(input(), asAgent()));

    expect(message.toSnapshot()).toEqual({
      id: message.id,
      version: 0,
      ticketId: TICKET,
      visibility: 'PUBLIC',
      author: { type: 'AGENT', id: ADA },
      body: SECRET_BODY,
      bodyFormat: 'PLAIN',
      createdAt: clock.now(),
      reply: { productId: PRODUCT, status: 'SCHEDULED', sendAt: inSeconds(10), sentAt: null, failureReason: null, effectsAppliedAt: null, channelWaitSince: null, channelWarnedAt: null, signature: 'Ada Lovelace · Acme', senderName: 'Ada Lovelace · Acme', awaitCustomerReply: false, sendNumber: 1, deliveryDelayedAt: null, bounceCode: null },
      attachmentIds: [],
    });
    expect(message.deliveryStatus).toBe(DeliveryStatus.SCHEDULED);
  });

  // ADR-0141 §3, §5: the changes of the copy and the mark «Incluir la conversación» travel with the reply, apart from its text, and only act on its delivery.
  describe('the copy changes and «Incluir la conversación» of a reply (ADR-0141 §3, §5)', () => {
    it('keeps what the agent adds and removes, and the mark, through a failure and a resend, and nothing in its events', () => {
      const message = expectOk(Message.scheduleReply(input({ copyChange: { add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] }, includeConversation: true }), asAgent()));
      expect(message.copyChange).toEqual({ add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] });
      expect(message.includesConversation).toBe(true);
      expect(JSON.stringify(message.peekEvents().map((event) => event.payload))).not.toContain('supplier');
      expectOk(message.startSending());
      expectOk(message.markFailed('RETRIES_EXHAUSTED', asSystem()));
      expectOk(message.resend(asAgent()));
      expect(message.copyChange).toEqual({ add: ['vendor@supplier.example.com'], remove: ['boss@acme.example.com'] });
      expect(message.includesConversation).toBe(true);
    });

    it('records the copy an e-mail reply left with when it is delivered, kept in its snapshot and never in its events', () => {
      const message = expectOk(Message.scheduleReply(input({ copyChange: { add: ['vendor@supplier.example.com'], remove: [] } }), asAgent()));
      expect(message.deliveredCopy).toBeUndefined();
      expectOk(message.startSending());
      expectOk(message.markDelivered(asSystem(), { cc: ['boss@acme.example.com', 'vendor@supplier.example.com'] }));
      expect(message.deliveredCopy).toEqual(['boss@acme.example.com', 'vendor@supplier.example.com']);
      expect(Message.fromSnapshot(message.toSnapshot()).deliveredCopy).toEqual(['boss@acme.example.com', 'vendor@supplier.example.com']);
      expect(JSON.stringify(message.peekEvents().map((event) => event.payload))).not.toContain('supplier');
      const inApp = expectOk(Message.scheduleReply(input(), asAgent()));
      expectOk(inApp.startSending());
      expectOk(inApp.markDelivered(asSystem()));
      expect(inApp.deliveredCopy).toBeUndefined();
      expect(inApp.toSnapshot().reply).not.toHaveProperty('deliveredCc');
    });

    it('keeps the copy of its last delivery only: a resend delivered without one records none', () => {
      const message = expectOk(Message.scheduleReply(input(), asAgent()));
      expectOk(message.startSending());
      expectOk(message.markDelivered(asSystem(), { cc: ['boss@acme.example.com'] }));
      expect(message.bounce({ code: 'UNKNOWN_RECIPIENT', sendNumber: 1, contactId: '00000000-0000-7000-8000-0000000000c9' }, asSystem()).applied).toBe(true);
      expectOk(message.resend(asAgent()));
      expectOk(message.startSending());
      expectOk(message.markDelivered(asSystem()));
      expect(message.deliveredCopy).toBeUndefined();
      expect(message.toSnapshot().reply).not.toHaveProperty('deliveredCc');
    });

    it('is no change and no conversation for a reply that does not ask for any, and its snapshot is as it was', () => {
      const message = expectOk(Message.scheduleReply(input(), asAgent()));
      expect(message.copyChange).toEqual({ add: [], remove: [] });
      expect(message.includesConversation).toBe(false);
      expect(message.toSnapshot().reply).not.toHaveProperty('copyChange');
      expect(message.toSnapshot().reply).not.toHaveProperty('includeConversation');
      expect(expectOk(Message.scheduleReply(input({ copyChange: { add: [], remove: [] }, includeConversation: false }), asAgent())).toSnapshot().reply).not.toHaveProperty('copyChange');
    });

    it('round-trips through its snapshot without sharing the lists', () => {
      const message = expectOk(Message.scheduleReply(input({ copyChange: { add: ['a@x.example.com'], remove: [] }, includeConversation: true }), asAgent()));
      const copy = Message.fromSnapshot(message.toSnapshot());
      expect(copy.copyChange).toEqual({ add: ['a@x.example.com'], remove: [] });
      expect(copy.includesConversation).toBe(true);
      expect(copy.toSnapshot()).toEqual(message.toSnapshot());
    });
  });

  // ADR-0145 §8: the reply keeps only that it asks for the missing fields, as the id of the request its e-mail makes; never the link.
  describe('a reply that asks the customer for the missing fields (ADR-0145 §8)', () => {
    const asking = (): Message => expectOk(Message.scheduleReply(input({ requestMissingFields: true }), asAgent()));

    it('has a request of its own, kept in its snapshot and never in its events', () => {
      const message = asking();
      const request = message.fieldRequestId;
      expect(request).toEqual(expect.any(String));
      expect(request).not.toBe(message.id);
      expect(Message.fromSnapshot(message.toSnapshot()).fieldRequestId).toBe(request);
      expect(JSON.stringify(message.peekEvents())).not.toContain(request);
    });

    it('makes a new request on every resend, so its link has its own days; a failed attempt of one send keeps the one it had', () => {
      const message = asking();
      const first = message.fieldRequestId;
      expectOk(message.startSending());
      expect(message.fieldRequestId).toBe(first);
      expectOk(message.markFailed('RETRIES_EXHAUSTED', asSystem()));
      expectOk(message.resend(asAgent()));
      expect(message.fieldRequestId).toEqual(expect.any(String));
      expect(message.fieldRequestId).not.toBe(first);
    });

    it('keeps it when its e-mail left with the link, and asks for nothing any more when it left without one', () => {
      const withLink = asking();
      const request = withLink.fieldRequestId;
      expectOk(withLink.startSending());
      expectOk(withLink.markDelivered(asSystem()));
      expect(withLink.fieldRequestId).toBe(request);
      const without = asking();
      expectOk(without.startSending());
      expectOk(without.markDelivered(asSystem(), { withoutFieldRequest: true }));
      expect(without.fieldRequestId).toBeUndefined();
      expect(without.deliveryStatus).toBe(DeliveryStatus.SENT);
    });

    it('is none for a reply that does not ask, also after a resend, and its snapshot is as it was', () => {
      const message = expectOk(Message.scheduleReply(input({ requestMissingFields: false }), asAgent()));
      expectOk(message.startSending());
      expectOk(message.markFailed('RETRIES_EXHAUSTED', asSystem()));
      expectOk(message.resend(asAgent()));
      expect(message.fieldRequestId).toBeUndefined();
      expect(message.toSnapshot().reply).not.toHaveProperty('fieldRequestId');
    });
  });

  // ADR-0058 §3: «Esperar respuesta del cliente» travels with the scheduled reply and only acts when it is delivered; a resend keeps it.
  it('carries the mark «Esperar respuesta del cliente» when the agent set it, through a failure and a resend, and nothing in its events', () => {
    const message = expectOk(Message.scheduleReply(input({ awaitCustomerReply: true }), asAgent()));
    expect([message.awaitsCustomerReply, scheduled().awaitsCustomerReply]).toEqual([true, false]);
    expect(message.peekEvents().map((event) => event.payload)).not.toContainEqual(expect.objectContaining({ awaitCustomerReply: expect.anything() }));
    expectOk(message.startSending());
    expectOk(message.markFailed('RETRIES_EXHAUSTED', asSystem()));
    expectOk(message.resend(asAgent()));
    expect(message.awaitsCustomerReply).toBe(true);
  });

  it('announces itself with ids only: never the body, the signature or the sender name (golden rule 7)', () => {
    const message = expectOk(Message.scheduleReply(input(), asAgent()));

    expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([
      ['ticketing.reply-scheduled', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, visibility: 'PUBLIC' }],
    ]);
    expect(JSON.stringify(message.peekEvents())).not.toMatch(/4242|acme\.example|Lovelace/);
  });

  it.each([
    ['an empty body', { body: '  ' }, 'body'],
    ['a ticket that is not an id', { ticketId: 'IBU-1' }, 'ticketId'],
    ['a product that is not an id', { productId: 'acme' }, 'productId'],
    ['an author that is not an id', { agentId: 'ada' }, 'authorId'],
    ['an invalid send instant', { sendAt: new Date(Number.NaN) }, 'sendAt'],
  ] as const)('refuses %s', (_, overrides, field) => {
    const refused = expectErr(Message.scheduleReply(input(overrides), asAgent()), InvalidMessageDataError);
    expect(refused.field).toBe(field);
  });

  it('is the only kind of message with a delivery: a customer message and an internal note have none', () => {
    const note = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'x' }, asAgent()));
    expect(note.toSnapshot().reply).toBeNull();
    expect(note.deliveryStatus).toBeUndefined();
  });

  describe('cancelling (only the author, only while SCHEDULED)', () => {
    it('moves a scheduled reply to CANCELLED and records it with ids', () => {
      const message = scheduled();
      expectOk(message.cancelDelivery(ADA, asAgent()));

      expect(message.deliveryStatus).toBe('CANCELLED');
      expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([
        ['ticketing.reply-cancelled', { ticketId: TICKET, productId: PRODUCT, messageId: message.id }],
      ]);
    });

    it('lets go of its files, which the undo gives back to the author, and keeps its text (ADR-0087)', () => {
      const file = '00000000-0000-7000-8000-0000000000f1';
      const message = scheduled({ attachmentIds: [file] });
      expectOk(message.cancelDelivery(ADA, asAgent()));

      expect(message.toSnapshot()).toMatchObject({ attachmentIds: [], body: SECRET_BODY });
    });

    it('keeps its files when the cancel is refused', () => {
      const file = '00000000-0000-7000-8000-0000000000f1';
      const message = scheduled({ attachmentIds: [file] });
      expectErr(message.cancelDelivery(GRACE, asAgent(GRACE)), ReplyCancelNotAllowedError);

      expect(message.attachmentIds).toEqual([file]);
    });

    it('refuses anybody but the author', () => {
      const message = scheduled();
      expectErr(message.cancelDelivery(GRACE, asAgent(GRACE)), ReplyCancelNotAllowedError);
      expect(message.deliveryStatus).toBe('SCHEDULED');
      expect(message.peekEvents()).toEqual([]);
    });

    it.each(['SENDING', 'SENT', 'FAILED', 'CANCELLED'] as const)('refuses a reply that is %s: it already left, or never will', (status) => {
      const message = inStatus(status);
      const refused = expectErr(message.cancelDelivery(ADA, asAgent()), ReplyDeliveryStateError);
      expect(refused.status).toBe(status);
    });

    it('refuses a message that is not a reply', () => {
      const note = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'x' }, asAgent()));
      expectErr(note.cancelDelivery(ADA, asAgent()), ReplyDeliveryStateError);
    });
  });

  describe('sending now (only the author, only while SCHEDULED: the undo window ends at once)', () => {
    it('makes a scheduled reply due now, silently: the delivery is still the fact', () => {
      const message = scheduled();
      expectOk(message.sendNow(ADA, asAgent()));

      expect(message.deliveryStatus).toBe('SCHEDULED');
      expect(message.toSnapshot().reply?.sendAt).toEqual(clock.now());
      expect(message.peekEvents()).toEqual([]);
    });

    it('refuses anybody but the author', () => {
      const message = scheduled();
      expectErr(message.sendNow(GRACE, asAgent(GRACE)), ReplySendNowNotAllowedError);
      expect(message.toSnapshot().reply?.sendAt).toEqual(inSeconds(10));
    });

    it.each(['SENDING', 'SENT', 'FAILED', 'CANCELLED'] as const)('refuses a reply that is %s', (status) => {
      const refused = expectErr(inStatus(status).sendNow(ADA, asAgent()), ReplyDeliveryStateError);
      expect(refused.status).toBe(status);
    });

    it('never moves a reply later than it was due', () => {
      const message = scheduled({ sendAt: inSeconds(-5) });
      expectOk(message.sendNow(ADA, asAgent()));
      expect(message.toSnapshot().reply?.sendAt).toEqual(inSeconds(-5));
    });
  });

  describe('releasing a held reply of a common reply (ADR-0076 §5: all its replies leave together)', () => {
    it('makes a held reply due at the shared instant, silently', () => {
      const message = scheduled({ sendAt: inSeconds(3600) });
      expectOk(message.releaseAt(inSeconds(12)));
      expect(message.deliveryStatus).toBe('SCHEDULED');
      expect(message.toSnapshot().reply?.sendAt).toEqual(inSeconds(12));
      expect(message.peekEvents()).toEqual([]);
    });

    it('never moves a reply later than it was due', () => {
      const message = scheduled({ sendAt: inSeconds(5) });
      expectOk(message.releaseAt(inSeconds(12)));
      expect(message.toSnapshot().reply?.sendAt).toEqual(inSeconds(5));
    });

    it.each(['SENDING', 'SENT', 'FAILED', 'CANCELLED'] as const)('refuses a reply that is %s', (status) => {
      expect(expectErr(inStatus(status).releaseAt(inSeconds(12)), ReplyDeliveryStateError).status).toBe(status);
    });
  });

  describe('held by a common reply (ADR-0076 §5, decision of 2026-10-21: never sent alone)', () => {
    const COMMON_REPLY = '00000000-0000-7000-8000-0000000000f9';
    const held = () => scheduled({ sendAt: inSeconds(3600), heldBy: { commonReplyId: COMMON_REPLY, until: inSeconds(3600) } });

    it('keeps the common reply that holds it and until when, through its snapshot', () => {
      const message = held();
      expect(message.heldBy).toEqual({ commonReplyId: COMMON_REPLY, until: inSeconds(3600) });
      expect(Message.fromSnapshot(message.toSnapshot()).toSnapshot()).toEqual(message.toSnapshot());
      expect(scheduled().heldBy).toBeUndefined();
    });

    it('is withdrawn by the system, CANCELLED with ReplyCancelled, while SCHEDULED', () => {
      const message = held();
      expectOk(message.withdrawHeld(asSystem()));
      expect(message.deliveryStatus).toBe('CANCELLED');
      expect(types(message)).toEqual(['ticketing.reply-cancelled']);
    });

    it('withdraws only a held reply, and only while SCHEDULED', () => {
      expectErr(scheduled().withdrawHeld(asSystem()), ReplyCancelNotAllowedError);
      const leaving = held();
      expectOk(leaving.startSending());
      expect(expectErr(leaving.withdrawHeld(asSystem()), ReplyDeliveryStateError).status).toBe('SENDING');
    });

    it('refuses the undo of its author on its own ticket: the undo is the common reply\'s, one for every ticket (ADR-0076 §5)', () => {
      const message = held();
      expectErr(message.cancelDelivery(ADA, asAgent()), ReplyInCommonReplyError);
      expect(message.deliveryStatus).toBe('SCHEDULED');
      expect(message.peekEvents()).toEqual([]);
      expectErr(held().cancelDelivery(GRACE, asAgent(GRACE)), ReplyCancelNotAllowedError); // whoever is not its author is told so first
    });

    it('takes «Enviar ahora» of its author and still leaves with the others: its time stays the joint send\'s (owner decision of 2026-10-21)', () => {
      const message = held();
      expectOk(message.sendNow(ADA, asAgent()));
      expect(message.toSnapshot().reply?.sendAt).toEqual(inSeconds(3600));
      expect(message.deliveryStatus).toBe('SCHEDULED');
    });

    it('is no longer held once resent by an agent on its ticket: a resend is a send of its own', () => {
      const message = held();
      expectOk(message.startSending());
      expectOk(message.markFailed('RECIPIENT_REJECTED', asSystem()));
      expectOk(message.resend(asAgent()));
      expect(message.heldBy).toBeUndefined();
    });
  });

  describe('delivering (the scheduler claims it: SCHEDULED → SENDING → SENT | FAILED)', () => {
    it('claims a scheduled reply silently: sending is no fact yet', () => {
      const message = scheduled();
      expectOk(message.startSending());

      expect(message.deliveryStatus).toBe('SENDING');
      expect(message.peekEvents()).toEqual([]);
    });

    it('refuses to claim a reply that is not SCHEDULED (a cancelled one never leaves)', () => {
      const message = inStatus('CANCELLED');
      expectErr(message.startSending(), ReplyDeliveryStateError);
    });

    it('marks a reply SENT at the instant it was delivered and records ReplyDelivered, the only trigger of side effects (golden rule 4)', () => {
      const message = sending();
      clock.advance({ seconds: 3 });
      expectOk(message.markDelivered(asSystem()));

      expect(message.toSnapshot().reply).toMatchObject({ status: 'SENT', sentAt: clock.now(), failureReason: null });
      expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([
        ['ticketing.reply-delivered', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, authorId: ADA }],
      ]);
    });

    it('marks a reply FAILED with a reason of a closed set, and records ReplyFailed', () => {
      const message = sending();
      expectOk(message.markFailed('RETRIES_EXHAUSTED', asSystem()));

      expect(message.toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'RETRIES_EXHAUSTED', sentAt: null });
      expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([
        ['ticketing.reply-failed', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, reason: 'RETRIES_EXHAUSTED' }],
      ]);
    });

    it.each(['SCHEDULED', 'SENT', 'FAILED', 'CANCELLED'] as const)('delivers or fails only a reply that is SENDING, not one %s', (status) => {
      expectErr(inStatus(status).markDelivered(asSystem()), ReplyDeliveryStateError);
      expectErr(inStatus(status).markFailed('MESSAGE_REJECTED', asSystem()), ReplyDeliveryStateError);
    });
  });

  describe('resending (FAILED → SCHEDULED, ADR-0048 §9)', () => {
    it('schedules a failed reply again, at once, forgetting why it failed', () => {
      const message = inStatus('FAILED');
      clock.advance({ minutes: 30 });
      expectOk(message.resend(asAgent(GRACE)));

      expect(message.toSnapshot().reply).toMatchObject({ status: 'SCHEDULED', sendAt: clock.now(), failureReason: null });
      expect(message.peekEvents().map((event) => [event.type, event.payload])).toEqual([['ticketing.reply-resent', { ticketId: TICKET, productId: PRODUCT, messageId: message.id }]]);
    });

    // ADR-0061 §3: each send of a reply has its own number, so a bounce or an uncertain retry of an earlier send never stands for the current one.
    it('counts its sends: the first is 1 and every resend adds one', () => {
      const message = inStatus('FAILED');
      expect(message.sendNumber).toBe(1);
      expectOk(message.resend(asAgent(GRACE)));
      expect(message.sendNumber).toBe(2);
      expectOk(message.startSending());
      expectOk(message.markFailed('MESSAGE_REJECTED', asSystem()));
      expectOk(message.resend(asAgent(GRACE)));
      expect(message.toSnapshot().reply?.sendNumber).toBe(3);
    });

    it('reads a reply stored before the send number as its first send', () => {
      const snapshot = inStatus('FAILED').toSnapshot();
      const older = { ...snapshot.reply!, sendNumber: undefined as unknown as number }; // the field did not exist
      expect(Message.fromSnapshot({ ...snapshot, reply: older }).sendNumber).toBe(1);
    });

    it.each(['SCHEDULED', 'SENDING', 'SENT', 'CANCELLED'] as const)('refuses a reply that is %s', (status) => {
      expectErr(inStatus(status).resend(asAgent()), ReplyDeliveryStateError);
    });
  });

  it('survives a round trip through its snapshot, delivery included', () => {
    const message = inStatus('FAILED');
    const copy = Message.fromSnapshot(message.toSnapshot());
    expect(copy.toSnapshot()).toEqual(message.toSnapshot());
    expect(types(copy)).toEqual([]);
  });
});

/** A reply that reached `status` through the state machine itself, its events acknowledged. */
function inStatus(status: DeliveryStatus): Message {
  const message = scheduled();
  if (status === 'CANCELLED') expectOk(message.cancelDelivery(ADA, asAgent()));
  if (status === 'SENDING' || status === 'SENT' || status === 'FAILED') expectOk(message.startSending());
  if (status === 'SENT') expectOk(message.markDelivered(asSystem()));
  if (status === 'FAILED') expectOk(message.markFailed('RECIPIENT_REJECTED', asSystem()));
  message.acknowledgeEvents(message.peekEvents());
  return message;
}

// ADR-0153 §2, ADR-0156 §11: one getter, "the MCP client whose assistant wrote this message for the agent": a reply keeps it in its delivery state, a note on the message.
describe('Message.viaMcpClient', () => {
  const reply = (viaMcpClient?: 'claude') => expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Done.', signature: null, senderName: 'Ada', sendAt: inSeconds(60), ...(viaMcpClient === undefined ? {} : { viaMcpClient }) }, asAgent()));
  const note = (viaMcpClient?: 'cursor') => expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body: 'Checked.', ...(viaMcpClient === undefined ? {} : { viaMcpClient }) }, asAgent()));

  it('is the mark of the reply for a reply and of the note for a note', () => {
    expect(reply('claude').viaMcpClient).toBe('claude');
    expect(note('cursor').viaMcpClient).toBe('cursor');
  });

  it('is undefined for a reply or a note written in the panel', () => {
    expect(reply().viaMcpClient).toBeUndefined();
    expect(note().viaMcpClient).toBeUndefined();
  });

  it('keeps the reply mark inside the reply state and the note mark outside it', () => {
    expect(reply('claude').toSnapshot()).toMatchObject({ reply: { viaMcpClient: 'claude' } });
    expect(reply('claude').toSnapshot()).not.toHaveProperty('viaMcpClient');
    expect(note('cursor').toSnapshot()).toMatchObject({ reply: null, viaMcpClient: 'cursor' });
  });
});
