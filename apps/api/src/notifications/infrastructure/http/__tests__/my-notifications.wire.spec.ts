import { agentNotificationSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { myNotificationView } from '../my-notifications.wire.js';

const row = {
  id: '00000000-0000-7000-8000-0000000000a1',
  kind: 'TICKET_ASSIGNED',
  ticketId: '00000000-0000-7000-8000-0000000000f1',
  ticketNumber: 'IBU-7',
  productId: '00000000-0000-7000-8000-0000000000e1',
  slaClock: null,
  bounceCode: null,
  automation: null,
  satisfactionRating: null,
  createdAt: new Date('2026-12-03T10:00:00.000Z'),
  readAt: null,
} as const;

describe('the wire of the bell (ADR-0140 §2)', () => {
  it('shows a SUBSCRIPTION_TICKET notice with what it follows, why and the reader\'s current name, valid under the contract', () => {
    const subscription = { target: 'COMPANY', targetId: '00000000-0000-7000-8000-00000000c101', reason: 'LINKED', name: 'ACME Ltda.' } as const;
    const view = myNotificationView({ ...row, kind: 'SUBSCRIPTION_TICKET', subscription });
    expect(view).toMatchObject({ kind: 'SUBSCRIPTION_TICKET', subscription, createdAt: '2026-12-03T10:00:00.000Z', readAt: null });
    expect(agentNotificationSchema.safeParse(view).success).toBe(true);
    expect(myNotificationView({ ...row, kind: 'SUBSCRIPTION_TICKET', subscription: { ...subscription, name: null } }).subscription?.name).toBeNull();
  });

  it('keeps the shape of every other notice: no `subscription`, no `automation` unless it is an automation notice', () => {
    const view = myNotificationView({ ...row, readAt: new Date('2026-12-03T10:05:00.000Z') });
    expect(view).not.toHaveProperty('subscription');
    expect(view).not.toHaveProperty('automation');
    expect(view.readAt).toBe('2026-12-03T10:05:00.000Z');
    const automation = { ruleId: '00000000-0000-7000-8000-0000000000d9', ruleName: 'Urgentes', text: 'Revisar hoy' };
    expect(myNotificationView({ ...row, kind: 'AUTOMATION_NOTICE', automation })).toMatchObject({ automation });
  });
});
