import { describe, expect, it } from 'vitest';
import type { AgentTicketView } from '@tasuke/sdk';
import { awaitsDelivery, secondsUntil } from '../delivery';

type Message = AgentTicketView['messages'][number];
const message = (reply: Message['reply']): Message => ({ id: 'm', visibility: 'PUBLIC', author: { type: 'AGENT', id: 'a' }, body: 'x', bodyFormat: 'PLAIN', createdAt: '2026-10-08T10:00:00.000Z', reply, attachments: [], email: null });
const delivery = (status: NonNullable<Message['reply']>['status']): Message['reply'] => ({ status, sendAt: '2026-10-08T10:00:10.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null });

describe('the delivery of replies, as the panel follows it', () => {
  it('waits while a reply is scheduled or being sent, and not once every one has left, failed or was undone', () => {
    expect(awaitsDelivery([message(null), message(delivery('SCHEDULED'))])).toBe(true);
    expect(awaitsDelivery([message(delivery('SENDING'))])).toBe(true);
    expect(awaitsDelivery([message(delivery('SENT')), message(delivery('FAILED')), message(delivery('CANCELLED')), message(null)])).toBe(false);
  });

  it('counts the whole seconds left until a reply leaves, never below zero', () => {
    const now = Date.parse('2026-10-08T10:00:00.000Z');
    expect(secondsUntil('2026-10-08T10:00:10.000Z', now)).toBe(10);
    expect(secondsUntil('2026-10-08T10:00:10.000Z', now + 9_100)).toBe(1);
    expect(secondsUntil('2026-10-08T10:00:10.000Z', now + 12_000)).toBe(0);
  });
});
