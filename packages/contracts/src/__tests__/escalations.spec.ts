import { describe, expect, it } from 'vitest';
import { escalateTicketRequestSchema, escalationSchema, escalationTicketLinkedSchema, escalationTicketUnlinkedSchema, linkEscalationTicketRequestSchema, escalationSlaSchema, escalationSummarySchema, escalationTicketSchema, listEscalationsQuerySchema, listMyEscalationsQuerySchema, escalationStateCountsSchema, escalationStateCountsQuerySchema, myEscalationStateCountsQuerySchema, redirectEscalationRequestSchema, resolveEscalationRequestSchema } from '../index.js';

const TEAM = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';

describe('escalation request schemas (ADR-0055)', () => {
  it('accepts an escalation with a team, a reason and a summary, trimmed as the domain keeps them', () => {
    expect(escalateTicketRequestSchema.parse({ teamId: TEAM, reason: '  Login fails ', summary: 'Since Monday' })).toEqual({ teamId: TEAM, reason: 'Login fails', summary: 'Since Monday' });
  });

  it.each([
    ['no reason', { teamId: TEAM, summary: 'x' }],
    ['a blank reason', { teamId: TEAM, reason: '   ', summary: 'x' }],
    ['a reason over 1000 characters', { teamId: TEAM, reason: 'x'.repeat(1001), summary: 'x' }],
    ['a summary over 5000 characters', { teamId: TEAM, reason: 'x', summary: 'x'.repeat(5001) }],
    ['a team that is not an id', { teamId: 'tech', reason: 'x', summary: 'x' }],
    ['a key it does not declare (the product is the ticket\'s)', { teamId: TEAM, reason: 'x', summary: 'x', productId: TEAM }],
  ])('refuses %s', (_, body) => {
    expect(escalateTicketRequestSchema.safeParse(body).success).toBe(false);
  });

  it('needs a resolution note and a redirect reason', () => {
    expect(resolveEscalationRequestSchema.safeParse({ resolution: '' }).success).toBe(false);
    expect(redirectEscalationRequestSchema.safeParse({ teamId: TEAM }).success).toBe(false);
  });

  it('takes the filters of late escalations in both lists and both counts, as words (ADR-0161 §8)', () => {
    for (const filter of [{ breached: 'true' }, { slaAtRiskOnly: 'true' }, { breached: 'false', slaAtRiskOnly: 'false' }]) {
      expect(listEscalationsQuerySchema.parse({ teamId: TEAM, ...filter })).toEqual({ teamId: TEAM, ...filter });
      expect(escalationStateCountsQuerySchema.parse({ productId: PRODUCT, ...filter })).toEqual({ productId: PRODUCT, ...filter });
      expect(listMyEscalationsQuerySchema.parse(filter)).toEqual(filter);
      expect(myEscalationStateCountsQuerySchema.parse(filter)).toEqual(filter);
    }
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, breached: 'yes' }).success).toBe(false);
    expect(listMyEscalationsQuerySchema.safeParse({ slaAtRiskOnly: '1' }).success).toBe(false);
  });

  it('orders both lists by a column, in a direction that needs an order (ADR-0161 §9)', () => {
    for (const sort of ['priority', 'subject', 'due', 'state', 'team', 'assignee', 'opened']) {
      expect(listEscalationsQuerySchema.parse({ teamId: TEAM, sort })).toEqual({ teamId: TEAM, sort });
      expect(listMyEscalationsQuerySchema.parse({ sort, direction: 'desc' })).toEqual({ sort, direction: 'desc' });
    }
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, sort: 'newest' }).success).toBe(false);
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, sort: 'team', direction: 'up' }).success).toBe(false);
    for (const refused of [listEscalationsQuerySchema.safeParse({ teamId: TEAM, direction: 'asc' }), listMyEscalationsQuerySchema.safeParse({ direction: 'asc' })]) expect(refused.error?.issues.map((issue) => issue.path)).toEqual([['direction']]);
    expect(escalationStateCountsQuerySchema.safeParse({ productId: PRODUCT, sort: 'team' }).success).toBe(false); // a count has no order
  });

  it('reads the queue query strictly: a team or a product, an optional state, a page (ADR-0129 §6)', () => {
    expect(listEscalationsQuerySchema.parse({ teamId: TEAM, state: 'PENDING', limit: '10' })).toEqual({ teamId: TEAM, state: 'PENDING', limit: 10 });
    expect(listEscalationsQuerySchema.parse({ teamId: TEAM })).toEqual({ teamId: TEAM });
    expect(listEscalationsQuerySchema.parse({ productId: PRODUCT })).toEqual({ productId: PRODUCT }); // every team the agent reads, every state
    expect(listEscalationsQuerySchema.parse({ teamId: TEAM, productId: PRODUCT })).toEqual({ teamId: TEAM, productId: PRODUCT }); // the team decides
    // ADR-0134 §1: only what the agent holds; `me` is the only value.
    expect(listEscalationsQuerySchema.parse({ teamId: TEAM, assignee: 'me' })).toEqual({ teamId: TEAM, assignee: 'me' });
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, assignee: 'someone' }).success).toBe(false);
    expect(escalationStateCountsQuerySchema.parse({ productId: PRODUCT, assignee: 'me' })).toEqual({ productId: PRODUCT, assignee: 'me' });
    expect(escalationStateCountsQuerySchema.safeParse({ productId: PRODUCT, assignee: PRODUCT }).success).toBe(false);
    for (const state of ['open', 'closed', 'PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']) expect(listEscalationsQuerySchema.safeParse({ productId: PRODUCT, state }).success).toBe(true);
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, state: 'OPEN' }).success).toBe(false);
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, state: 'all' }).success).toBe(false); // «Todos» is no state: leave it out
    expect(listEscalationsQuerySchema.safeParse({ teamId: TEAM, scope: 'all' }).success).toBe(false);
  });

  it('refuses a queue query with neither a team nor a product, naming the product (ADR-0129 §6)', () => {
    for (const query of [{}, { state: 'PENDING' }, { limit: '5' }]) {
      const parsed = listEscalationsQuerySchema.safeParse(query);
      expect(parsed.success).toBe(false);
      expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([['productId']]);
    }
  });

  it('reads «Mis derivaciones» strictly: an optional view, a state for any view, and a page (ADR-0062 §3, ADR-0129 §6)', () => {
    expect(listMyEscalationsQuerySchema.parse({})).toEqual({});
    expect(listMyEscalationsQuerySchema.parse({ scope: 'all', limit: '5' })).toEqual({ scope: 'all', limit: 5 });
    expect(listMyEscalationsQuerySchema.parse({ scope: 'assigned' })).toEqual({ scope: 'assigned' });
    for (const scope of ['all', 'assigned', 'opened'] as const)
      for (const state of ['all', 'open', 'closed', 'PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'] as const) expect(listMyEscalationsQuerySchema.parse({ scope, state })).toEqual({ scope, state });
    expect(listMyEscalationsQuerySchema.parse({ state: 'closed' })).toEqual({ state: 'closed' }); // no view: «Todas» with a state is no 422 any more
    expect(listMyEscalationsQuerySchema.safeParse({ scope: 'everyone' }).success).toBe(false);
    expect(listMyEscalationsQuerySchema.safeParse({ scope: 'team' }).success).toBe(false); // renamed to `all`, no alias
    expect(listMyEscalationsQuerySchema.safeParse({ scope: 'opened', state: 'OPEN' }).success).toBe(false);
    expect(listMyEscalationsQuerySchema.safeParse({ teamId: TEAM }).success).toBe(false);
  });

  it('reads the counts of a queue like its list without the page, and the states to count as a comma-separated list (ADR-0129 §6)', () => {
    expect(escalationStateCountsQuerySchema.parse({ teamId: TEAM })).toEqual({ teamId: TEAM });
    expect(escalationStateCountsQuerySchema.parse({ productId: PRODUCT, state: 'open', states: 'PENDING,IN_PROGRESS' })).toEqual({ productId: PRODUCT, state: 'open', states: 'PENDING,IN_PROGRESS' });
    expect(escalationStateCountsQuerySchema.safeParse({}).error?.issues.map((issue) => issue.path)).toEqual([['productId']]);
    for (const extra of [{ limit: '5' }, { cursor: 'c' }, { states: 'PENDING,' }, { states: 'OPEN' }, { states: 'PENDING,PENDING,PENDING,PENDING,PENDING,PENDING' }, { states: '' }])
      expect(escalationStateCountsQuerySchema.safeParse({ teamId: TEAM, ...extra }).success).toBe(false);
    expect(myEscalationStateCountsQuerySchema.parse({ scope: 'assigned', state: 'closed', states: 'RESOLVED' })).toEqual({ scope: 'assigned', state: 'closed', states: 'RESOLVED' });
    expect(myEscalationStateCountsQuerySchema.parse({})).toEqual({});
    for (const extra of [{ limit: '5' }, { cursor: 'c' }, { teamId: TEAM }, { states: 'nope' }]) expect(myEscalationStateCountsQuerySchema.safeParse(extra).success).toBe(false);
  });

  it('answers a capped count per state and nothing of any escalation (ADR-0129 §6)', () => {
    const counts = [{ state: 'PENDING', count: 1000, capped: true }, { state: 'RESOLVED', count: 0, capped: false }];
    expect(escalationStateCountsSchema.parse({ counts, items: [{ id: TEAM }] })).toEqual({ counts });
    expect(escalationStateCountsSchema.safeParse({ counts: [{ state: 'OPEN', count: 1, capped: false }] }).success).toBe(false);
    expect(escalationStateCountsSchema.safeParse({ counts: [{ state: 'PENDING', count: -1, capped: false }] }).success).toBe(false);
  });

  it('carries when a closed escalation closed, and never the closing text (ADR-0062 §3)', () => {
    const row = {
      id: TEAM, productId: TEAM, ticketIds: [TEAM], ownerTeamId: TEAM, state: 'RESOLVED', teamId: TEAM, level: 2, takerId: TEAM, redirectCount: 0, openedAt: '2026-01-01T00:00:00.000Z', legStartedAt: '2026-01-01T00:00:00.000Z',
      tickets: [], closedAt: '2026-01-02T00:00:00.000Z',
    };
    expect(escalationSummarySchema.parse({ ...row, closure: { text: 'Refunded' } })).toEqual(row);
    expect(escalationSummarySchema.parse({ ...row, closedAt: null })).toEqual({ ...row, closedAt: null });
    const before: Partial<typeof row> = { ...row };
    delete before.closedAt;
    expect(escalationSummarySchema.parse(before)).toEqual(before); // optional on the wire
    expect(escalationSummarySchema.safeParse({ ...row, closedAt: 'yesterday' }).success).toBe(false);
  });

  it('strips a text from a row of a list (an allowlist: the texts are read one escalation at a time)', () => {
    const row = {
      id: TEAM, productId: TEAM, ticketIds: [TEAM], ownerTeamId: TEAM, state: 'PENDING', teamId: TEAM, level: 2, takerId: null, redirectCount: 0, openedAt: '2026-01-01T00:00:00.000Z', legStartedAt: '2026-01-01T00:00:00.000Z',
      tickets: [{ id: TEAM, number: 'IBU-7', subject: null, excerpt: 'It fails', priority: 'HIGH' }],
    };
    expect(escalationSummarySchema.parse({ ...row, reason: 'Jane cannot log in' })).toEqual(row);
  });

  it('carries the level SLA of the current leg, per clock, computed when read (ADR-0058 §6); none, or null, for an escalation without clocks', () => {
    const row = {
      id: TEAM, productId: TEAM, ticketIds: [TEAM], ownerTeamId: TEAM, state: 'IN_PROGRESS', teamId: TEAM, level: 2, takerId: TEAM, redirectCount: 0, openedAt: '2026-01-01T00:00:00.000Z', legStartedAt: '2026-01-01T00:00:00.000Z',
      tickets: [],
    };
    const sla = {
      take: { state: 'STOPPED', standing: 'MET', metAt: '2026-01-01T00:20:00.000Z' },
      resolve: { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2026-01-01T04:00:00.000Z' },
    };
    expect(escalationSummarySchema.parse({ ...row, sla })).toEqual({ ...row, sla });
    expect(escalationSummarySchema.parse({ ...row, sla: null })).toEqual({ ...row, sla: null });
    expect(escalationSummarySchema.parse(row)).toEqual(row); // a server before the level clocks sends none
    expect(escalationSlaSchema.safeParse({ ...sla, take: { ...sla.take, standing: 'LATE' } }).success).toBe(false);
    expect(escalationSlaSchema.safeParse({ ...sla, take: { ...sla.take, state: 'WAITING' } }).success).toBe(false);
    expect(escalationSlaSchema.parse({ ...sla, take: { ...sla.take, targetMinutes: 30, elapsedMinutes: 20 } })).toEqual(sla); // an allowlist
    expect(escalationSchema.shape.sla).toBeDefined();
    // ADR-0136 §5: `take: null` for a leg without a live take clock (its team does not measure it, or it is suspended): the badge shows the time to resolve alone
    expect(escalationSummarySchema.parse({ ...row, sla: { ...sla, take: null } }).sla).toEqual({ ...sla, take: null });
    expect(escalationSlaSchema.safeParse({ resolve: sla.resolve }).success).toBe(false); // null, never absent
    expect(escalationSlaSchema.safeParse({ ...sla, resolve: null }).success).toBe(false); // the time to resolve is always there
    // ADR-0060 §8.6, §8.8: the policy the clocks kept, by id and name, or no name and `policyDeleted` once deleted; absent for clocks from before the policies
    const named = { ...sla, policyId: TEAM, policyName: 'Premium', policyDeleted: false };
    const deleted = { ...sla, policyId: TEAM, policyName: null, policyDeleted: true };
    expect(escalationSummarySchema.parse({ ...row, sla: named }).sla).toEqual(named);
    expect(escalationSlaSchema.parse(deleted)).toEqual(deleted);
    expect(escalationSlaSchema.safeParse({ ...named, policyId: 'premium' }).success).toBe(false);
  });

  it('carries what a queue shows of each ticket: its number, subject (or excerpt) and priority, and nothing of its contact', () => {
    const ticket = { id: TEAM, number: 'IBU-7', subject: 'Cannot log in', excerpt: 'It fails', priority: 'URGENT' };
    expect(escalationTicketSchema.parse({ ...ticket, contact: { email: 'jane@acme.example.com' } })).toEqual(ticket);
    expect(escalationTicketSchema.safeParse({ ...ticket, priority: 'CRITICAL' }).success).toBe(false);
  });

  it('carries the status category of each ticket and whether it was discarded, for a common reply to its tickets (ADR-0076 §3), optional for older rows', () => {
    const ticket = { id: TEAM, number: 'IBU-7', subject: null, excerpt: 'It fails', priority: 'NORMAL' };
    expect(escalationTicketSchema.parse({ ...ticket, statusCategory: 'SOLVED', discarded: false })).toEqual({ ...ticket, statusCategory: 'SOLVED', discarded: false });
    expect(escalationTicketSchema.parse({ ...ticket, statusCategory: null, discarded: true })).toEqual({ ...ticket, statusCategory: null, discarded: true });
    expect(escalationTicketSchema.parse(ticket)).toEqual(ticket);
    expect(escalationTicketSchema.safeParse({ ...ticket, statusCategory: 'DONE' }).success).toBe(false);
  });

  it('carries the topic and the tags of each ticket by id, for the escalation queues (ADR-0155), optional for older rows', () => {
    const ticket = { id: TEAM, number: 'IBU-7', subject: null, excerpt: 'It fails', priority: 'NORMAL' };
    expect(escalationTicketSchema.parse({ ...ticket, topicId: PRODUCT, tagIds: [TEAM] })).toEqual({ ...ticket, topicId: PRODUCT, tagIds: [TEAM] });
    expect(escalationTicketSchema.parse({ ...ticket, topicId: null, tagIds: [] })).toEqual({ ...ticket, topicId: null, tagIds: [] });
    expect(escalationTicketSchema.parse(ticket)).toEqual(ticket);
    expect(escalationTicketSchema.safeParse({ ...ticket, tagIds: ['Billing'] }).success).toBe(false);
  });
});

describe('linking tickets to an escalation (ADR-0066 §6)', () => {
  const TICKET = '00000000-0000-7000-8000-0000000000b2';
  const ESCALATION = '00000000-0000-7000-8000-0000000000e1';

  it('reads a link strictly: one ticket id, nothing else', () => {
    expect(linkEscalationTicketRequestSchema.parse({ ticketId: TICKET })).toEqual({ ticketId: TICKET });
    expect(linkEscalationTicketRequestSchema.safeParse({}).success).toBe(false);
    expect(linkEscalationTicketRequestSchema.safeParse({ ticketId: 'IBU-2' }).success).toBe(false);
    expect(linkEscalationTicketRequestSchema.safeParse({ ticketId: TICKET, productId: TICKET }).success).toBe(false);
  });

  it('answers the escalation, the ticket and whether the link or the unlink changed anything', () => {
    expect(escalationTicketLinkedSchema.parse({ escalationId: ESCALATION, ticketId: TICKET, linked: false })).toEqual({ escalationId: ESCALATION, ticketId: TICKET, linked: false });
    expect(escalationTicketUnlinkedSchema.parse({ escalationId: ESCALATION, ticketId: TICKET, unlinked: true })).toEqual({ escalationId: ESCALATION, ticketId: TICKET, unlinked: true });
    expect(escalationTicketLinkedSchema.safeParse({ escalationId: ESCALATION, ticketId: TICKET }).success).toBe(false);
  });

  it('names the origin ticket of a whole escalation, the one that is never unlinked; optional on the wire', () => {
    const shape = escalationSchema.shape.originTicketId;
    expect(shape.safeParse(TICKET).success).toBe(true);
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse('IBU-1').success).toBe(false);
  });

  it('lists the related tickets that were not linked when the ticket was escalated, by id and reason (ADR-0076 §2); optional on the wire', () => {
    const shape = escalationSchema.shape.relatedLinkSkips;
    expect(shape.parse([{ ticketId: TICKET, reason: 'SOLVED' }, { ticketId: TICKET, reason: 'ESCALATION_LIMIT_REACHED' }])).toHaveLength(2);
    expect(shape.safeParse(undefined).success).toBe(true);
    expect(shape.safeParse([{ ticketId: TICKET, reason: 'BECAUSE' }]).success).toBe(false);
    expect(shape.safeParse([{ ticketId: 'IBU-1', reason: 'SOLVED' }]).success).toBe(false);
  });
});
