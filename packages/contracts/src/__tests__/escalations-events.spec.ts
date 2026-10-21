import { describe, expect, it } from 'vitest';
import { escalationsEventSchemas } from '../index.js';

const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000c3';
const AGENT = '00000000-0000-7000-8000-0000000000d1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000d2';
const REQUEST = '00000000-0000-7000-8000-0000000000f1';

const valid = {
  'escalations.escalation-opened': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TEAM, level: 2 },
  'escalations.escalation-taken': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, agentId: AGENT },
  'escalations.escalation-assigned': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, agentId: AGENT, previousAgentId: null },
  'escalations.information-requested': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TEAM, level: 2, requestId: REQUEST },
  'escalations.information-provided': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, requestId: REQUEST },
  'escalations.escalation-redirected': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], fromTeamId: TEAM, teamId: OTHER_TEAM, level: 3, redirectCount: 1 },
  'escalations.escalation-resolved': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2 },
  'escalations.escalation-returned': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2 },
  'escalations.note-added': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, noteId: REQUEST },
  'escalations.escalation-released': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, agentId: AGENT, releasedBy: OTHER_AGENT },
  'escalations.ticket-linked': { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: ESCALATION, teamId: TEAM },
  'escalations.ticket-unlinked': { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: ESCALATION, teamId: TEAM },
  'escalations.level-sla-at-risk': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, clock: 'TAKE' },
  'escalations.level-sla-breached': { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TEAM, level: 2, clock: 'RESOLVE' },
} as const;
const types = Object.keys(valid) as Array<keyof typeof valid>;

describe('escalationsEventSchemas (outbox payload contracts, ADR-0021, ADR-0055 §8)', () => {
  it('declares exactly the events the escalations context records', () => {
    expect(Object.keys(escalationsEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(escalationsEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  // Strict on purpose (golden rules 2 and 7): the texts of an escalation and anything of the customer refuse the event instead of leaking into the outbox.
  it.each(types.flatMap((type) => ['reason', 'summary', 'question', 'answer', 'note', 'body', 'teamName', 'email'].map((key) => [type, key] as const)))(
    'refuses a %s that carries %s, a key it does not declare',
    (type, key) => {
      expect(escalationsEventSchemas[type].safeParse({ ...valid[type], [key]: 'jane@example.test wrote this' }).success).toBe(false);
    },
  );

  it('refuses a leg at the level of the help desk and an escalation linked to no ticket', () => {
    expect(escalationsEventSchemas['escalations.escalation-opened'].safeParse({ ...valid['escalations.escalation-opened'], level: 1 }).success).toBe(false);
    expect(escalationsEventSchemas['escalations.escalation-opened'].safeParse({ ...valid['escalations.escalation-opened'], ticketIds: [] }).success).toBe(false);
  });

  it('refuses a third redirect (ADR-0055 §3: two per escalation)', () => {
    expect(escalationsEventSchemas['escalations.escalation-redirected'].safeParse({ ...valid['escalations.escalation-redirected'], redirectCount: 3 }).success).toBe(false);
  });

  it.each(['escalations.ticket-linked', 'escalations.ticket-unlinked'] as const)('refuses a %s whose ticket or window key is not an id (ADR-0066 §6)', (type) => {
    expect(escalationsEventSchemas[type].safeParse({ ...valid[type], ticketId: 'IBU-2' }).success).toBe(false);
    expect(escalationsEventSchemas[type].safeParse({ ...valid[type], windowKey: 'jane@example.test' }).success).toBe(false);
  });

  // ADR-0071 §4, §9: additive fields, ids only; the events recorded before them still parse (staging keeps them).
  it('reads a release recorded before releasedBy existed, and the system\'s release (null)', () => {
    const before = Object.fromEntries(Object.entries(valid['escalations.escalation-released']).filter(([key]) => key !== 'releasedBy'));
    expect(escalationsEventSchemas['escalations.escalation-released'].safeParse(before).success).toBe(true);
    expect(escalationsEventSchemas['escalations.escalation-released'].safeParse({ ...before, releasedBy: null }).success).toBe(true);
    expect(escalationsEventSchemas['escalations.escalation-released'].safeParse({ ...before, releasedBy: 'Jane' }).success).toBe(false);
  });

  it('names the agent an assignment took the escalation from by id, or null', () => {
    const assigned = valid['escalations.escalation-assigned'];
    expect(escalationsEventSchemas['escalations.escalation-assigned'].safeParse({ ...assigned, previousAgentId: OTHER_AGENT }).success).toBe(true);
    expect(escalationsEventSchemas['escalations.escalation-assigned'].safeParse({ ...assigned, previousAgentId: 'Jane' }).success).toBe(false);
    const without = Object.fromEntries(Object.entries(assigned).filter(([key]) => key !== 'previousAgentId'));
    expect(escalationsEventSchemas['escalations.escalation-assigned'].safeParse(without).success).toBe(false);
  });

  // ADR-0058 §6, ADR-0074 §5: a level target at risk or breached, by ids and closed words only.
  it('names the level clock of an at-risk or breached notice by its closed word', () => {
    for (const type of ['escalations.level-sla-at-risk', 'escalations.level-sla-breached'] as const) {
      expect(escalationsEventSchemas[type].safeParse({ ...valid[type], clock: 'FIRST_RESPONSE' }).success).toBe(false);
      expect(escalationsEventSchemas[type].safeParse({ ...valid[type], level: 1 }).success).toBe(false);
    }
  });
});
