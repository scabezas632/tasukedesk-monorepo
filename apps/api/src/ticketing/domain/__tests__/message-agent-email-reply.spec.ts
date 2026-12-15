import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { BounceCode, DeliveryReportSkip, Message } from '../message.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';

const clock = new FakeClock(new Date('2026-12-15T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } });

const agentReply = (): Message =>
  expectOk(
    Message.agentEmailReply(
      {
        ticketId: TICKET,
        productId: PRODUCT,
        agentId: ADA,
        body: 'Hello, it is fixed',
        email: { messageId: 'ada-1@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] },
        senderName: 'Ada',
        deliveredCc: ['bo@example.org'],
      },
      ctx(),
    ),
  );

describe('an agent\'s e-mail stored as a reply (ADR-0150 §2)', () => {
  it('is PUBLIC, written by the agent and already SENT: no delivery is scheduled and nothing is sent by Tasuke', () => {
    const message = agentReply();
    expect(message.toSnapshot()).toMatchObject({
      visibility: 'PUBLIC',
      author: { type: 'AGENT', id: ADA },
      reply: { productId: PRODUCT, status: 'SENT', sendAt: clock.now(), sentAt: clock.now(), effectsAppliedAt: null, signature: null, senderName: 'Ada', awaitCustomerReply: false, sendNumber: 1, fromAgentEmail: true, deliveredCc: ['bo@example.org'] },
    });
    expect(message.toSnapshot().reply).not.toHaveProperty('heldBy');
    expect(message.toSnapshot().reply).not.toHaveProperty('copyChange');
    expect(message.fromAgentEmail).toBe(true);
    expect(message.emailMessageId).toBe('ada-1@mail.example.org');
  });

  it('records ReplyDelivered (and no ReplyScheduled) with the author, so the effects of a delivered reply run', () => {
    const message = agentReply();
    expect(message.peekEvents().map((event) => event.type)).toEqual(['ticketing.reply-delivered']);
    expect(message.peekEvents()[0]?.payload).toMatchObject({ ticketId: TICKET, productId: PRODUCT, messageId: message.id, authorId: ADA });
  });

  it('takes its delivery effects once, like any delivered reply', () => {
    const message = agentReply();
    expect(message.takeDeliveryEffects(ctx())).toBe(true);
    expect(message.takeDeliveryEffects(ctx())).toBe(false);
  });

  it('is never resent, undone, sent now or touched by a delivery report', () => {
    const message = agentReply();
    expect(message.resend(ctx()).isErr()).toBe(true);
    expect(message.sendNow(ADA, ctx()).isErr()).toBe(true);
    expect(message.cancelDelivery(ADA, ctx()).isErr()).toBe(true);
    expect(message.bounce({ code: BounceCode.OTHER, sendNumber: 1, contactId: CONTACT }, ctx())).toEqual({ applied: false, skipped: DeliveryReportSkip.NOT_A_REPLY });
    expect(message.noteDeliveryDelayed(clock.now(), 1)).toEqual({ applied: false, skipped: DeliveryReportSkip.NOT_A_REPLY });
    expect(message.deliveryStatus).toBe('SENT');
  });
});
