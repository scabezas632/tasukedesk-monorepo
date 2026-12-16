import { describe, expect, it } from 'vitest';
import { NotificationPolicy } from '../notification.policy.js';
import type { NotificationFact } from '../notification.policy.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const GRACE = '00000000-0000-7000-8000-0000000000a3';
const ticket = { id: '00000000-0000-7000-8000-0000000000f1', number: 'IBU-1', productId: '00000000-0000-7000-8000-0000000000e1', ownerTeamId: '00000000-0000-7000-8000-0000000000b1', assigneeId: ADA };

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
    // ADR-0056 §2: the help desk hears of its escalation through the agent the ticket is assigned to.
    ['the specialist asked for information on an assigned ticket', { kind: 'ESCALATION_INFORMATION_REQUESTED', ticket, by: { type: 'AGENT', id: GRACE } }, [ADA]],
    ['an escalation of an assigned ticket was resolved', { kind: 'ESCALATION_RESOLVED', ticket, by: { type: 'AGENT', id: GRACE } }, [ADA]],
    ['an escalation of an assigned ticket was returned', { kind: 'ESCALATION_RETURNED', ticket, by: { type: 'AGENT', id: GRACE } }, [ADA]],
    ['an escalation of a ticket nobody has was resolved', { kind: 'ESCALATION_RESOLVED', ticket: { ...ticket, assigneeId: null }, by: { type: 'AGENT', id: GRACE } }, []],
    ['an escalation resolved by the assignee themselves', { kind: 'ESCALATION_RESOLVED', ticket, by: { type: 'AGENT', id: ADA } }, []],
    ['information asked by the assignee themselves', { kind: 'ESCALATION_INFORMATION_REQUESTED', ticket, by: { type: 'AGENT', id: ADA } }, []],
    // ADR-0071 §5, §9: the agent an escalation was assigned to, the one it was taken from and the team it went back to; never for one's own act.
    ['an escalation assigned to somebody by a supervisor', { kind: 'ESCALATION_ASSIGNED', ticket, assigneeId: GRACE, by: { type: 'AGENT', id: SAM } }, [GRACE]],
    ['an escalation an agent assigned to themselves', { kind: 'ESCALATION_ASSIGNED', ticket, assigneeId: GRACE, by: { type: 'AGENT', id: GRACE } }, []],
    ['an escalation reassigned away from somebody by another member', { kind: 'ESCALATION_UNASSIGNED', ticket, previousAgentId: GRACE, by: { type: 'AGENT', id: SAM } }, [GRACE]],
    ['an escalation its holder reassigned to another', { kind: 'ESCALATION_UNASSIGNED', ticket, previousAgentId: GRACE, by: { type: 'AGENT', id: GRACE } }, []],
    ['an escalation released by a member: the rest of the team', { kind: 'ESCALATION_RELEASED', ticket, activeTeamMemberIds: [GRACE, SAM, GRACE], by: { type: 'AGENT', id: SAM } }, [GRACE]],
    ['an escalation released by a supervisor outside the team: every member', { kind: 'ESCALATION_RELEASED', ticket, activeTeamMemberIds: [GRACE, SAM], by: { type: 'AGENT', id: ADA } }, [GRACE, SAM]],
    // ADR-0058 §5: an SLA notice goes to the assignee, or to the help desk's SUPERVISORs and above when nobody has the ticket.
    ['a clock of an assigned ticket at risk', { kind: 'SLA_AT_RISK', ticket, clock: 'FIRST_RESPONSE', supervisorIds: [SAM] }, [ADA]],
    ['a clock of an assigned ticket breached', { kind: 'SLA_BREACHED', ticket, clock: 'RESOLUTION', supervisorIds: [SAM] }, [ADA]],
    ['a clock of a ticket nobody has at risk: its help desk supervisors, once each', { kind: 'SLA_AT_RISK', ticket: { ...ticket, assigneeId: null }, clock: 'RESOLUTION', supervisorIds: [SAM, GRACE, SAM] }, [SAM, GRACE]],
    ['a clock of a ticket nobody has breached, and no supervisor', { kind: 'SLA_BREACHED', ticket: { ...ticket, assigneeId: null }, clock: 'RESOLUTION', supervisorIds: [] }, []],
    // ADR-0058 §6: a level target of an escalation at risk or breached: who took it (whoever has the ticket), else the SUPERVISORs (and above) of the team it is at.
    ['an escalation SLA at risk, taken by somebody', { kind: 'ESCALATION_SLA_AT_RISK', ticket, clock: 'TAKE', takerId: GRACE, supervisorIds: [] }, [GRACE]],
    ['an escalation SLA breached, taken by somebody', { kind: 'ESCALATION_SLA_BREACHED', ticket, clock: 'RESOLVE', takerId: GRACE, supervisorIds: [] }, [GRACE]],
    ['an escalation SLA at risk that nobody took', { kind: 'ESCALATION_SLA_AT_RISK', ticket, clock: 'TAKE', takerId: null, supervisorIds: [SAM, GRACE, SAM] }, [SAM, GRACE]],
    ['an escalation SLA breached that nobody took, at a team without supervisors', { kind: 'ESCALATION_SLA_BREACHED', ticket, clock: 'TAKE', takerId: null, supervisorIds: [] }, []],
    // ADR-0061 §7: the bounce is the system's, so the author is told even when they are the assignee (once).
    ['a reply bounced: its author and the assignee', { kind: 'REPLY_BOUNCED', ticket, authorId: SAM, supervisorIds: [GRACE] }, [SAM, ADA]],
    ['a reply of the assignee bounced: once', { kind: 'REPLY_BOUNCED', ticket, authorId: ADA, supervisorIds: [] }, [ADA]],
    ['a reply bounced on a ticket nobody has: its author and the help desk supervisors, once each', { kind: 'REPLY_BOUNCED', ticket: { ...ticket, assigneeId: null }, authorId: SAM, supervisorIds: [GRACE, SAM, GRACE] }, [SAM, GRACE]],
    // ADR-0086 §7: a low rating tells the agent the survey was attributed to at send time, never the ticket's current assignee nor its team.
    ['a low rating of a survey attributed to the assignee', { kind: 'SATISFACTION_LOW_RATING', ticket, assigneeId: ADA }, [ADA]],
    ['a low rating of a ticket reassigned since the survey was sent', { kind: 'SATISFACTION_LOW_RATING', ticket, assigneeId: GRACE }, [GRACE]],
    // ADR-0110 §3, §5: the interlocutor of an internal request is the origin ticket's assignee now, else who opened the request; never told of their own act.
    ['an internal request resolved: the assignee of the origin ticket', { kind: 'INTERNAL_REQUEST_RESOLVED', ticket, openedBy: SAM, by: { type: 'SYSTEM', id: 'lifecycle' } }, [ADA]],
    ['an internal request resolved on an origin ticket nobody has: who opened it', { kind: 'INTERNAL_REQUEST_RESOLVED', ticket: { ...ticket, assigneeId: null }, openedBy: SAM, by: { type: 'SYSTEM', id: 'lifecycle' } }, [SAM]],
    ['an internal request replied: the assignee of the origin ticket', { kind: 'INTERNAL_REQUEST_REPLIED', ticket, openedBy: SAM, by: { type: 'AGENT', id: GRACE } }, [ADA]],
    ['an internal request replied on an origin ticket nobody has: who opened it', { kind: 'INTERNAL_REQUEST_REPLIED', ticket: { ...ticket, assigneeId: null }, openedBy: SAM, by: { type: 'AGENT', id: GRACE } }, [SAM]],
    ['an internal request replied by the interlocutor themself: nobody', { kind: 'INTERNAL_REQUEST_REPLIED', ticket, openedBy: SAM, by: { type: 'AGENT', id: ADA } }, []],
    ['an internal request resolved by the interlocutor themself: nobody', { kind: 'INTERNAL_REQUEST_RESOLVED', ticket: { ...ticket, assigneeId: null }, openedBy: SAM, by: { type: 'AGENT', id: SAM } }, []],
    // ADR-0154 §2: the origin ticket ended: the assignee of the dependent ticket or, without one, its team's active members; never who ended the origin ticket.
    ['an origin ticket ended: the assignee of the dependent ticket', { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket, activeTeamMemberIds: [SAM], by: { type: 'AGENT', id: GRACE } }, [ADA]],
    ['an origin ticket ended and nobody has the dependent ticket: its team once each', { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket: { ...ticket, assigneeId: null }, activeTeamMemberIds: [SAM, ADA, SAM], by: { type: 'AGENT', id: GRACE } }, [SAM, ADA]],
    ['an origin ticket ended by a member of the team: not that member', { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket: { ...ticket, assigneeId: null }, activeTeamMemberIds: [SAM, ADA], by: { type: 'AGENT', id: ADA } }, [SAM]],
    ['an origin ticket ended by the assignee of the dependent ticket: nobody', { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket, activeTeamMemberIds: [SAM], by: { type: 'AGENT', id: ADA } }, []],
    ['an origin ticket ended by an automation: still the assignee, only an agent is left out', { kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticket, activeTeamMemberIds: [], by: { type: 'AUTOMATION', id: ADA } }, [ADA]],
  ])('%s', (_, fact, expected) => {
    expect(policy.recipientsOf(fact)).toEqual(expected);
  });
});
