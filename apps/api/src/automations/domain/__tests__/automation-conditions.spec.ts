import { describe, expect, it } from 'vitest';
import { matchesConditions } from '../automation-conditions.js';
import type { AutomationTicketFacts } from '../automation-conditions.js';
import type { AutomationCondition } from '../automation-rule.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c9';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';

const facts = (overrides: Partial<AutomationTicketFacts> = {}): AutomationTicketFacts => ({
  ticketId: TICKET,
  productId: PRODUCT,
  channel: 'EMAIL',
  topicId: TOPIC,
  priority: 'HIGH',
  assigneeId: null,
  ownerTeamId: TEAM,
  companyId: COMPANY,
  statusId: STATUS,
  statusCategory: 'OPEN',
  sla: { FIRST_RESPONSE: 'BREACHED', RESOLUTION: null },
  ...overrides,
});

describe('matchesConditions', () => {
  it('matches every ticket when both groups are empty', () => {
    expect(matchesConditions({ all: [], any: [] }, facts())).toBe(true);
  });

  it.each<[string, AutomationCondition, boolean]>([
    ['channel is', { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, true],
    ['channel is not', { field: 'CHANNEL', operator: 'IS_NOT', value: 'EMAIL' }, false],
    ['topic is', { field: 'TOPIC', operator: 'IS', value: TOPIC }, true],
    ['topic is another', { field: 'TOPIC', operator: 'IS', value: OTHER_TOPIC }, false],
    ['topic is none', { field: 'TOPIC', operator: 'IS', value: null }, false],
    ['priority is', { field: 'PRIORITY', operator: 'IS', value: 'HIGH' }, true],
    ['assignee is none', { field: 'ASSIGNEE', operator: 'IS', value: null }, true],
    ['assignee is not ada', { field: 'ASSIGNEE', operator: 'IS_NOT', value: ADA }, true],
    ['owner team is', { field: 'OWNER_TEAM', operator: 'IS', value: TEAM }, true],
    ['company is not none', { field: 'COMPANY', operator: 'IS_NOT', value: null }, true],
    ['status category is', { field: 'STATUS_CATEGORY', operator: 'IS', value: 'OPEN' }, true],
    ['status category is not', { field: 'STATUS_CATEGORY', operator: 'IS_NOT', value: 'OPEN' }, false],
    ['status by id', { field: 'STATUS', operator: 'IS', value: STATUS }, true],
    ['sla first response breached', { field: 'SLA', operator: 'IS', clock: 'FIRST_RESPONSE', value: 'BREACHED' }, true],
    ['sla resolution without a clock', { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'BREACHED' }, false],
    ['sla resolution without a clock is not', { field: 'SLA', operator: 'IS_NOT', clock: 'RESOLUTION', value: 'BREACHED' }, true],
  ])('%s → %s', (_, condition, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts())).toBe(expected);
  });

  it('needs every condition of all', () => {
    const all: AutomationCondition[] = [
      { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' },
      { field: 'PRIORITY', operator: 'IS', value: 'URGENT' },
    ];
    expect(matchesConditions({ all, any: [] }, facts())).toBe(false);
    expect(matchesConditions({ all, any: [] }, facts({ priority: 'URGENT' }))).toBe(true);
  });

  it('needs one condition of any when it has some, on top of all', () => {
    const any: AutomationCondition[] = [
      { field: 'PRIORITY', operator: 'IS', value: 'URGENT' },
      { field: 'TOPIC', operator: 'IS', value: TOPIC },
    ];
    expect(matchesConditions({ all: [], any }, facts())).toBe(true);
    expect(matchesConditions({ all: [], any }, facts({ topicId: null }))).toBe(false);
    expect(matchesConditions({ all: [{ field: 'CHANNEL', operator: 'IS', value: 'WEB' }], any }, facts())).toBe(false);
  });
});
