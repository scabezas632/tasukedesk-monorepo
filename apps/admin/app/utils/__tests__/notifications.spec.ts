import { describe, expect, it } from 'vitest';
import type { AgentNotification } from '@tasuke/sdk';
import { badgeText, bellItems, grewFrom, ticketPathOf } from '../notifications';

const notice = (over: Partial<AgentNotification> = {}): AgentNotification => ({
  id: 'n1',
  kind: 'TICKET_ASSIGNED',
  ticketId: 't1',
  ticketNumber: 'IBU-4',
  productId: 'p1',
  createdAt: '2026-10-13T10:00:00.000Z',
  readAt: null,
  ...over,
});

describe('the bell', () => {
  it.each([
    [null, ''],
    [0, ''],
    [7, '7'],
    [99, '99'],
    [100, '99+'],
  ])('shows %s unread as "%s" on its badge', (count, text) => {
    expect(badgeText(count)).toBe(text);
  });

  it('names each notice\'s product from the products of the agent, and says whether it was read', () => {
    const items = bellItems([notice(), notice({ id: 'n2', productId: 'p2', readAt: '2026-10-13T10:05:00.000Z', kind: 'CUSTOMER_MESSAGE' })], [{ id: 'p1', name: 'iBuilder' }]);
    expect(items).toEqual([
      { id: 'n1', kind: 'TICKET_ASSIGNED', ticketNumber: 'IBU-4', productName: 'iBuilder', createdAt: '2026-10-13T10:00:00.000Z', read: false },
      { id: 'n2', kind: 'CUSTOMER_MESSAGE', ticketNumber: 'IBU-4', productName: '', createdAt: '2026-10-13T10:00:00.000Z', read: true },
    ]);
  });

  // ADR-0058 §5: an SLA notice keeps the target it is about, so the bell can name it.
  it('keeps the target of an SLA notice, and adds nothing to the other kinds', () => {
    const [sla, other] = bellItems([notice({ kind: 'SLA_BREACHED', slaClock: 'RESOLUTION' }), notice({ id: 'n2', slaClock: null })], []);
    expect(sla).toMatchObject({ kind: 'SLA_BREACHED', slaClock: 'RESOLUTION' });
    expect(other).not.toHaveProperty('slaClock');
    expect(bellItems([notice({ kind: 'ESCALATION_SLA_AT_RISK', slaClock: 'TAKE' })], [])[0]).toMatchObject({ kind: 'ESCALATION_SLA_AT_RISK', slaClock: 'TAKE' });
  });

  // ADR-0086 §7: a low-rating notice keeps its rating and the scale it was given on, so the bell says «Mal», not «0».
  it('keeps the rating and the scale of a low-rating notice, and adds neither to the other kinds', () => {
    const [low, other] = bellItems([notice({ kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS' }), notice({ id: 'n2', satisfactionRating: null, satisfactionScale: null })], []);
    expect(low).toMatchObject({ kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS' });
    expect(other).not.toHaveProperty('satisfactionScale');
  });

  // ADR-0061 §7: a bounce notice keeps its code, so the bell can say why.
  it('keeps the code of a bounce notice, and adds none to the other kinds', () => {
    const [bounced, other] = bellItems([notice({ kind: 'REPLY_BOUNCED', bounceCode: 'MAILBOX_FULL' }), notice({ id: 'n2', bounceCode: null })], []);
    expect(bounced).toMatchObject({ kind: 'REPLY_BOUNCED', bounceCode: 'MAILBOX_FULL' });
    // ADR-0085 §3: a rule's notice carries its rule's name and its admin's text; no other kind carries a text.
    const automation = { ruleId: '00000000-0000-7000-8000-0000000000d1', ruleName: 'Urgentes', text: 'Revisar hoy' };
    const [ruled] = bellItems([notice({ kind: 'AUTOMATION_NOTICE', automation })], []);
    expect(ruled).toMatchObject({ kind: 'AUTOMATION_NOTICE', automation: { ruleName: 'Urgentes', text: 'Revisar hoy' } });
    expect(other).not.toHaveProperty('automation');
    expect(other).not.toHaveProperty('bounceCode');
  });

  it('opens the ticket of a notice in the inbox', () => {
    expect(ticketPathOf(notice())).toBe('/inbox/t1');
  });

  it.each(['ESCALATION_OPENED', 'ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED', 'ESCALATION_SLA_AT_RISK', 'ESCALATION_SLA_BREACHED', 'ESCALATION_ASSIGNED', 'ESCALATION_UNASSIGNED', 'ESCALATION_RELEASED'] as const)('opens the ticket of %s with its escalations in view (ADR-0055, ADR-0056, ADR-0058 §6)', (kind) => {
    expect(ticketPathOf(notice({ kind }))).toBe('/inbox/t1#escalations');
  });

  it.each([
    [null, 2, false],
    [2, 2, false],
    [3, 2, false],
    [2, 3, true],
  ])('announces a count that went from %s to %s: %s (only news, never the first read)', (before, after, expected) => {
    expect(grewFrom(before, after)).toBe(expected);
  });
});
