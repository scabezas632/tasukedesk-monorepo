import { describe, expect, it } from 'vitest';
import { commonReplySchema, MAX_COMMON_REPLY_TICKETS, sendCommonReplyRequestSchema } from '../index.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER = '00000000-0000-7000-8000-0000000000a2';
const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE = '00000000-0000-7000-8000-0000000000c1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

const send = { group: { kind: 'RELATED', ticketId: TICKET }, ticketIds: [TICKET, OTHER], body: 'The outage is over' };

describe('common replies (ADR-0076 §3-7)', () => {
  it('caps a common reply at 200 tickets', () => {
    expect(MAX_COMMON_REPLY_TICKETS).toBe(200);
    expect(sendCommonReplyRequestSchema.safeParse({ ...send, ticketIds: Array.from({ length: 201 }, () => TICKET) }).success).toBe(false);
    expect(sendCommonReplyRequestSchema.safeParse({ ...send, ticketIds: [] }).success).toBe(false);
  });

  it('takes a group of related tickets or of an escalation, the chosen tickets, the text and the files', () => {
    expect(sendCommonReplyRequestSchema.parse(send)).toEqual(send);
    const escalation = { ...send, group: { kind: 'ESCALATION', escalationId: ESCALATION }, body: '', attachmentIds: [FILE] };
    expect(sendCommonReplyRequestSchema.parse(escalation)).toEqual(escalation);
  });

  it.each([
    ['no text and no file', { body: '  ' }],
    ['a group of another kind', { group: { kind: 'PRODUCT', ticketId: TICKET } }],
    ['a group that names a ticket by number', { group: { kind: 'RELATED', ticketId: 'IBU-1042' } }],
    ['copies to other addresses (golden rule 7)', { cc: ['jane@acme.example.com'] }],
    ['an internal visibility (golden rule 2)', { visibility: 'INTERNAL' }],
  ])('refuses %s', (_, override) => {
    expect(sendCommonReplyRequestSchema.safeParse({ ...send, ...override }).success).toBe(false);
  });

  it('reads back the result of each ticket, with a closed code and never free text', () => {
    const view = {
      id: MESSAGE,
      status: 'RELEASED',
      group: { kind: 'RELATED', ticketId: TICKET },
      authorId: AGENT,
      body: 'The outage is over',
      attachmentIds: [],
      requestedAt: '2026-10-21T12:00:00.000Z',
      sendAt: '2026-10-21T12:00:12.000Z',
      tickets: [
        { ticketId: TICKET, status: 'PREPARED', messageId: MESSAGE, code: null, deliveryStatus: 'SCHEDULED' },
        { ticketId: OTHER, status: 'SKIPPED', messageId: null, code: 'REPLY_NOT_ALLOWED', deliveryStatus: null },
      ],
    };
    expect(commonReplySchema.parse(view)).toEqual(view);
    const leaky = { ...view, tickets: [{ ...view.tickets[1], code: 'jane@acme.example.com bounced' }] };
    expect(commonReplySchema.safeParse(leaky).success).toBe(false);
  });
});
