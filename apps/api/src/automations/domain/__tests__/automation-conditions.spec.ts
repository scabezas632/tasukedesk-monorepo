import { describe, expect, it } from 'vitest';
import { inTimeRuleScope, matchesConditions, timeRuleCutoffOf, timeTriggerHolds } from '../automation-conditions.js';
import type { AutomationTicketFacts } from '../automation-conditions.js';
import type { AutomationCondition, AutomationTimeTrigger } from '../automation-rule.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c9';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';
const CHURN = '00000000-0000-7000-8000-0000000000f1';
const SALES = '00000000-0000-7000-8000-0000000000f2';
const ALIAS = '00000000-0000-7000-8000-0000000000a7';
const OTHER_ALIAS = '00000000-0000-7000-8000-0000000000a8';

const ENTERED = new Date('2026-10-20T12:00:00.000Z');
const HOUR_MS = 3_600_000;

const facts = (overrides: Partial<AutomationTicketFacts> = {}): AutomationTicketFacts => ({
  ticketId: TICKET,
  productId: PRODUCT,
  channel: 'EMAIL',
  origin: 'NEW',
  topicId: TOPIC,
  priority: 'HIGH',
  assigneeId: null,
  ownerTeamId: TEAM,
  companyId: COMPANY,
  statusId: STATUS,
  statusCategory: 'OPEN',
  sla: { FIRST_RESPONSE: 'BREACHED', RESOLUTION: null },
  statusEnteredAt: ENTERED,
  tagIds: [SALES],
  companyTagIds: [CHURN],
  aliasId: ALIAS,
  ...overrides,
});

describe('matchesConditions', () => {
  it('matches every ticket when both groups are empty', () => {
    expect(matchesConditions({ all: [], any: [] }, facts())).toBe(true);
  });

  it.each<[string, AutomationCondition, boolean]>([
    ['channel is', { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, true],
    ['channel is not', { field: 'CHANNEL', operator: 'IS_NOT', value: 'EMAIL' }, false],
    ['origin is new', { field: 'ORIGIN', operator: 'IS', value: 'NEW' }, true],
    ['origin is a split', { field: 'ORIGIN', operator: 'IS', value: 'SPLIT' }, false],
    ['origin is not a split', { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }, true],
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

  // ADR-0091 §5: «el ticket tiene / no tiene la etiqueta X» and «la empresa del ticket tiene / no tiene la etiqueta X»: IS is "has", IS_NOT is "has not".
  it.each<[string, AutomationCondition, Partial<AutomationTicketFacts>, boolean]>([
    ['the ticket has the tag', { field: 'TICKET_TAG', operator: 'IS', value: SALES }, {}, true],
    ['the ticket has a tag it lacks', { field: 'TICKET_TAG', operator: 'IS', value: CHURN }, {}, false],
    ['the ticket has not the tag it has', { field: 'TICKET_TAG', operator: 'IS_NOT', value: SALES }, {}, false],
    ['the ticket has not a tag it lacks', { field: 'TICKET_TAG', operator: 'IS_NOT', value: CHURN }, {}, true],
    ['the company has the tag', { field: 'COMPANY_TAG', operator: 'IS', value: CHURN }, {}, true],
    ['the company has a tag only the ticket has', { field: 'COMPANY_TAG', operator: 'IS', value: SALES }, {}, false],
    ['the company has not the tag it has', { field: 'COMPANY_TAG', operator: 'IS_NOT', value: CHURN }, {}, false],
    ['a ticket without company has no company tag', { field: 'COMPANY_TAG', operator: 'IS', value: CHURN }, { companyId: null, companyTagIds: [] }, false],
    ['a ticket without company has not the company tag', { field: 'COMPANY_TAG', operator: 'IS_NOT', value: CHURN }, { companyId: null, companyTagIds: [] }, true],
  ])('tags: %s → %s', (_, condition, overrides, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts(overrides))).toBe(expected);
  });

  // ADR-0116 §14: «el ticket entró con el alias X», on the alias the ticket stored; a ticket without one never IS an alias.
  it.each<[string, AutomationCondition, Partial<AutomationTicketFacts>, boolean]>([
    ['the ticket entered with the alias', { field: 'ALIAS', operator: 'IS', value: ALIAS }, {}, true],
    ['the ticket entered with another alias', { field: 'ALIAS', operator: 'IS', value: OTHER_ALIAS }, {}, false],
    ['the ticket did not enter with its alias', { field: 'ALIAS', operator: 'IS_NOT', value: ALIAS }, {}, false],
    ['the ticket did not enter with another alias', { field: 'ALIAS', operator: 'IS_NOT', value: OTHER_ALIAS }, {}, true],
    ['a ticket without an alias', { field: 'ALIAS', operator: 'IS', value: ALIAS }, { aliasId: null }, false],
    ['a ticket without an alias is not the alias', { field: 'ALIAS', operator: 'IS_NOT', value: ALIAS }, { aliasId: null }, true],
  ])('alias: %s → %s', (_, condition, overrides, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts(overrides))).toBe(expected);
  });

  it('combines tag conditions with "all" and "any" as the others', () => {
    const any: AutomationCondition[] = [
      { field: 'TICKET_TAG', operator: 'IS', value: CHURN },
      { field: 'COMPANY_TAG', operator: 'IS', value: CHURN },
    ];
    expect(matchesConditions({ all: [{ field: 'TICKET_TAG', operator: 'IS', value: SALES }], any }, facts())).toBe(true);
    expect(matchesConditions({ all: [{ field: 'TICKET_TAG', operator: 'IS', value: SALES }], any }, facts({ companyTagIds: [] }))).toBe(false);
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

describe('rules by time (ADR-0085 §1)', () => {
  const solvedFor4Days: AutomationTimeTrigger = { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } };
  const solved = facts({ statusCategory: 'SOLVED' });
  const after = (hours: number) => new Date(ENTERED.getTime() + hours * HOUR_MS);

  it('places the cutoff the threshold before now, whatever unit the admin wrote', () => {
    const now = new Date('2026-10-25T12:00:00.000Z');
    expect(timeRuleCutoffOf(solvedFor4Days, now)).toEqual(new Date('2026-10-21T12:00:00.000Z'));
    expect(timeRuleCutoffOf({ ...solvedFor4Days, after: { amount: 4, unit: 'DAYS' } }, now)).toEqual(new Date('2026-10-21T12:00:00.000Z'));
    expect(timeRuleCutoffOf({ ...solvedFor4Days, after: { amount: 90, unit: 'MINUTES' } }, now)).toEqual(new Date('2026-10-25T10:30:00.000Z'));
  });

  it.each<[string, number, boolean]>([
    ['less than the threshold', 95, false],
    ['exactly the threshold', 96, false],
    ['more than the threshold', 97, true],
  ])('holds only once the ticket has been in its current status for MORE than the threshold: %s', (_, hours, expected) => {
    expect(timeTriggerHolds(solvedFor4Days, solved, after(hours))).toBe(expected);
  });

  it('counts from when the ticket entered its CURRENT status: a reopened ticket starts again', () => {
    expect(timeTriggerHolds(solvedFor4Days, facts({ statusCategory: 'SOLVED', statusEnteredAt: after(50) }), after(100))).toBe(false);
  });

  it.each<[string, AutomationTimeTrigger['status'], Partial<AutomationTicketFacts>, boolean]>([
    ['any status: an open ticket', null, { statusCategory: 'OPEN' }, true],
    ['any status: a solved ticket', null, { statusCategory: 'SOLVED' }, true],
    ['any status: never a closed ticket', null, { statusCategory: 'CLOSED' }, false],
    ['the category it names', { category: 'SOLVED', statusId: null }, { statusCategory: 'SOLVED' }, true],
    ['another category', { category: 'SOLVED', statusId: null }, { statusCategory: 'WAITING_CUSTOMER' }, false],
    ['the status it names, by id', { category: 'OPEN', statusId: STATUS }, { statusCategory: 'OPEN', statusId: STATUS }, true],
    ['another status of the category', { category: 'OPEN', statusId: STATUS }, { statusCategory: 'OPEN', statusId: TOPIC }, false],
  ])('reaches the tickets in the status it names: %s', (_, status, overrides, expected) => {
    const trigger: AutomationTimeTrigger = { ...solvedFor4Days, status };
    expect(inTimeRuleScope(trigger, facts(overrides))).toBe(expected);
    expect(timeTriggerHolds(trigger, facts(overrides), after(200))).toBe(expected);
  });
});
