import { escalationSchema, escalationSummarySchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FROZEN_AT } from '../../../../../test/support/frozen-data.js';
import type { EscalationSummaryRow, EscalationView } from '../../../application/escalation-queries.js';
import { escalationToWire, summaryToWire } from '../escalation-wire.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const at = new Date('2027-01-05T10:00:00.000Z');
const MARK = { frozenAt: FROZEN_AT, contentWithheld: true } as const;
const WIRE_MARK = { frozenAt: FROZEN_AT.toISOString(), contentWithheld: true };

/** ADR-0191 §5: what the client is told of an escalation whose ticket has its data frozen, through the schema of the answer, which drops what it does not name. */
describe('an escalation on the wire', () => {
  const ticket = { id: id('b1'), number: 'IBU-7', subject: null, excerpt: '', priority: 'HIGH', tagIds: [id('e1')] } as const;
  const shared = {
    id: id('a1'), productId: id('aa'), ownerTeamId: id('c1'), ticketIds: [ticket.id], state: 'PENDING', teamId: id('c2'), level: 2, takerId: null, redirectCount: 0,
    openedAt: at, levelSla: null, sla: null,
  } as const;
  const view: EscalationView = {
    ...shared, originTicketId: ticket.id, reason: '', summary: '', openedBy: id('f1'), legs: [{ teamId: id('c2'), level: 2, startedAt: at, reason: null, takenBy: null, takenAt: null }] as unknown as EscalationView['legs'],
    informationRequests: [], notes: [], closure: null, relatedLinkSkips: [], tickets: [ticket],
  };
  const row = { ...shared, legStartedAt: at, levelSlaDueKey: null, closedAt: null, tickets: [ticket] } as unknown as EscalationSummaryRow;

  it('says so of the escalation and of its ticket', () => {
    expect(escalationSchema.parse(escalationToWire({ ...view, ...MARK, tickets: [{ ...ticket, ...MARK }] }))).toMatchObject({ ...WIRE_MARK, tickets: [WIRE_MARK] });
    expect(escalationSummarySchema.parse(summaryToWire({ ...row, tickets: [{ ...ticket, ...MARK }] })).tickets).toEqual([{ ...ticket, ...WIRE_MARK }]);
  });

  it('says nothing of it for any other', () => {
    const wire = escalationSchema.parse(escalationToWire(view));
    for (const answer of [wire, wire.tickets[0]]) for (const key of ['frozenAt', 'contentWithheld']) expect(answer).not.toHaveProperty(key);
  });
});
