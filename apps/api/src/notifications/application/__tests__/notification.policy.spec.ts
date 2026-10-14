import { describe, expect, it } from 'vitest';
import { NotificationPolicy } from '../notification.policy.js';
import type { NotificationFact } from '../notification.policy.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const GRACE = '00000000-0000-7000-8000-0000000000a3';
const ticket = { id: '00000000-0000-7000-8000-0000000000f1', number: 'IBU-1', productId: '00000000-0000-7000-8000-0000000000e1', assigneeId: ADA };

const policy = new NotificationPolicy();

/** Who is told of what (SP-17): the same rule for the panel's bell and, later, for Slack (SP-18/19). */
describe('NotificationPolicy', () => {
  it.each<[string, NotificationFact, string[]]>([
    ['a ticket assigned to somebody by a supervisor', { kind: 'TICKET_ASSIGNED', ticket, assigneeId: ADA, by: { type: 'AGENT', id: SAM } }, [ADA]],
    ['a ticket an agent took for themselves', { kind: 'TICKET_ASSIGNED', ticket, assigneeId: ADA, by: { type: 'AGENT', id: ADA } }, []],
    ['a ticket the system assigned', { kind: 'TICKET_ASSIGNED', ticket, assigneeId: ADA, by: { type: 'SYSTEM', id: 'automation' } }, [ADA]],
    ['a customer message on an assigned ticket', { kind: 'CUSTOMER_MESSAGE', ticket }, [ADA]],
    ['a customer message on a ticket nobody has', { kind: 'CUSTOMER_MESSAGE', ticket: { ...ticket, assigneeId: null } }, []],
    ['an escalation opened to a team', { kind: 'ESCALATION_OPENED', ticket, activeTeamMemberIds: [GRACE, SAM], by: { type: 'AGENT', id: ADA } }, [GRACE, SAM]],
    ['an escalation to a team whose members repeat', { kind: 'ESCALATION_OPENED', ticket, activeTeamMemberIds: [GRACE, GRACE], by: { type: 'AGENT', id: ADA } }, [GRACE]],
    ['an escalation redirected by a member of the team that receives it: not to themselves', { kind: 'ESCALATION_OPENED', ticket, activeTeamMemberIds: [GRACE, SAM], by: { type: 'AGENT', id: SAM } }, [GRACE]],
  ])('%s', (_, fact, expected) => {
    expect(policy.recipientsOf(fact)).toEqual(expected);
  });
});
