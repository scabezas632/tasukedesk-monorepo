import { describe, expect, it } from 'vitest';
import { actualOf, inTimeRuleScope, matchesConditions, timeRuleCutoffOf, timeTriggerHolds } from '../automation-conditions.js';
import type { AutomationTicketFacts } from '../automation-conditions.js';
import type { AutomationCondition, AutomationCustomFieldOperator, AutomationTimeTrigger } from '../automation-rule.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c9';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const IT_PRODUCT = '00000000-0000-7000-8000-0000000000ac';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ad';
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
  customFields: [],
  customerRequiredFields: 'MISSING',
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
    ['the customer\'s required fields are missing', { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }, true], // ADR-0145 §1
    ['the customer\'s required fields are complete', { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'COMPLETE' }, false],
    ['the customer\'s required fields are not complete', { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' }, true],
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

  // ADR-0149 §2: «Equipo de la derivación», the team the event that ran the rule reached. Without one (a trial without a team) it never holds, not even IS_NOT.
  it.each<[string, AutomationCondition, Partial<AutomationTicketFacts>, boolean]>([
    ['the escalation reached the team', { field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }, { escalationTeamId: TEAM }, true],
    ['the escalation reached another team', { field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }, { escalationTeamId: OTHER_TEAM }, false],
    ['the escalation is not of a team it did not reach', { field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: TEAM }, { escalationTeamId: OTHER_TEAM }, true],
    ['the escalation is not of the team it reached', { field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: TEAM }, { escalationTeamId: TEAM }, false],
    ['no escalation team', { field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }, {}, false],
    ['no escalation team is not', { field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: TEAM }, {}, false],
  ])('escalation team: %s → %s', (_, condition, overrides, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts(overrides))).toBe(expected);
  });

  it('answers the team the escalation reached as the actual value of its condition, and nothing without one', () => {
    const condition: AutomationCondition = { field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM };
    expect(actualOf(condition, facts({ escalationTeamId: OTHER_TEAM }))).toBe(OTHER_TEAM);
    expect(actualOf(condition, facts())).toBeUndefined();
  });

  // ADR-0151 §2: «Producto de la solicitud», the product the request that ran the rule was opened to. Without one (a trial without a product) it never holds, not even IS_NOT.
  it.each<[string, AutomationCondition, Partial<AutomationTicketFacts>, boolean]>([
    ['the request went to the product', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: IT_PRODUCT }, { internalRequestProductId: IT_PRODUCT }, true],
    ['the request went to another product', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: IT_PRODUCT }, { internalRequestProductId: OTHER_PRODUCT }, false],
    ['the request is not to a product it did not go to', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: IT_PRODUCT }, { internalRequestProductId: OTHER_PRODUCT }, true],
    ['the request is not to the product it went to', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: IT_PRODUCT }, { internalRequestProductId: IT_PRODUCT }, false],
    ['no request product', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: IT_PRODUCT }, {}, false],
    ['no request product is not', { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: IT_PRODUCT }, {}, false],
  ])('internal request product: %s → %s', (_, condition, overrides, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts(overrides))).toBe(expected);
  });

  it('answers the product the request went to as the actual value of its condition, and nothing without one', () => {
    const condition: AutomationCondition = { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: IT_PRODUCT };
    expect(actualOf(condition, facts({ internalRequestProductId: OTHER_PRODUCT }))).toBe(OTHER_PRODUCT);
    expect(actualOf(condition, facts())).toBeUndefined();
  });

  // ADR-0154 §4: «Estado del ticket de origen», the state the origin ticket ended in. Without one (a trial without it) it never holds, not even IS_NOT.
  it.each<[string, AutomationCondition, Partial<AutomationTicketFacts>, boolean]>([
    ['solved is solved', { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }, { originTicketState: 'SOLVED' }, true],
    ['closed is not solved', { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }, { originTicketState: 'CLOSED' }, false],
    ['discarded is discarded', { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'DISCARDED' }, { originTicketState: 'DISCARDED' }, true],
    ['closed is not "is not closed"', { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'CLOSED' }, { originTicketState: 'CLOSED' }, false],
    ['solved is "is not closed"', { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'CLOSED' }, { originTicketState: 'SOLVED' }, true],
    ['discarded is "is not solved"', { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'SOLVED' }, { originTicketState: 'DISCARDED' }, true],
    ['no state is not "is"', { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }, {}, false],
    ['no state is not "is not"', { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'SOLVED' }, {}, false],
  ])('origin ticket state: %s → %s', (_, condition, overrides, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, facts(overrides))).toBe(expected);
  });

  it('answers the state the origin ticket ended in as the actual value of its condition, and nothing without one', () => {
    const condition: AutomationCondition = { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' };
    expect(actualOf(condition, facts({ originTicketState: 'CLOSED' }))).toBe('CLOSED');
    expect(actualOf(condition, facts())).toBeUndefined();
  });

  it('answers the state of the origin ticket to no other condition of the facts', () => {
    expect(matchesConditions({ all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] }, facts({ originTicketState: 'SOLVED' }))).toBe(true);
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

// ADR-0135 §3: a condition on the first-response SLA never holds in a ticket that does not measure it (the key is absent from its facts), not even `IS_NOT`.
describe('an SLA condition on a clock the ticket does not measure (ADR-0135 §3)', () => {
  const unmeasured = (): AutomationTicketFacts => facts({ sla: { RESOLUTION: 'ON_TIME' } });
  it.each<[string, AutomationCondition, boolean]>([
    ['first response is breached', { field: 'SLA', operator: 'IS', clock: 'FIRST_RESPONSE', value: 'BREACHED' }, false],
    ['first response is not breached', { field: 'SLA', operator: 'IS_NOT', clock: 'FIRST_RESPONSE', value: 'BREACHED' }, false],
    ['resolution is on time, as before', { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'ON_TIME' }, true],
    ['resolution is not on time, as before', { field: 'SLA', operator: 'IS_NOT', clock: 'RESOLUTION', value: 'ON_TIME' }, false],
    ['resolution is not breached, as before', { field: 'SLA', operator: 'IS_NOT', clock: 'RESOLUTION', value: 'BREACHED' }, true],
  ])('%s', (_name, condition, expected) => {
    expect(matchesConditions({ all: [condition], any: [] }, unmeasured())).toBe(expected);
  });

  it('keeps ADR-0085: a ticket with no SLA at all has no standing, so IS_NOT still holds', () => {
    const noSla = facts({ sla: { FIRST_RESPONSE: null, RESOLUTION: null } });
    expect(matchesConditions({ all: [{ field: 'SLA', operator: 'IS_NOT', clock: 'FIRST_RESPONSE', value: 'BREACHED' }], any: [] }, noSla)).toBe(true);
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

describe('a custom field condition (ADR-0118 §13)', () => {
  const PROJECT = '00000000-0000-7000-8000-00000000f001';
  const URGENT = '00000000-0000-7000-8000-00000000f002';
  const SEATS = '00000000-0000-7000-8000-00000000f003';
  const MODULES = '00000000-0000-7000-8000-00000000f004';
  const ARCHIVED = '00000000-0000-7000-8000-00000000f005';

  const withValues = facts({
    customFields: [
      { fieldId: PROJECT, type: 'SELECT', value: 'obra-1' },
      { fieldId: URGENT, type: 'CHECKBOX', value: true },
      { fieldId: SEATS, type: 'NUMBER', value: 12 },
      { fieldId: MODULES, type: 'MULTI_SELECT', value: ['planos', 'costos'] },
    ],
  });
  const empty = facts({
    customFields: [
      { fieldId: PROJECT, type: 'SELECT', value: null },
      { fieldId: URGENT, type: 'CHECKBOX', value: null },
      { fieldId: SEATS, type: 'NUMBER', value: null },
      { fieldId: MODULES, type: 'MULTI_SELECT', value: null },
    ],
  });
  const on = (fieldId: string, operator: AutomationCustomFieldOperator, value: string | number | boolean): AutomationCondition => ({ field: 'CUSTOM_FIELD', fieldId, operator, value });

  it.each<[string, AutomationCondition, boolean, boolean]>([
    ['select is its value', on(PROJECT, 'IS', 'obra-1'), true, false],
    ['select is another value', on(PROJECT, 'IS', 'obra-2'), false, false],
    ['select is not another value (no value is not it either)', on(PROJECT, 'IS_NOT', 'obra-2'), true, true],
    ['select is not its value', on(PROJECT, 'IS_NOT', 'obra-1'), false, true],
    ['checkbox is checked', on(URGENT, 'IS', true), true, false],
    ['checkbox is unchecked (no value is unchecked)', on(URGENT, 'IS', false), false, true],
    ['checkbox is not checked', on(URGENT, 'IS_NOT', true), false, true],
    ['number is', on(SEATS, 'IS', 12), true, false],
    ['number is, compared as a number', on(SEATS, 'IS', 12.0), true, false],
    ['number greater than', on(SEATS, 'GT', 11.5), true, false],
    ['number greater than itself', on(SEATS, 'GT', 12), false, false],
    ['number less than', on(SEATS, 'LT', 100), true, false],
    ['number less than a smaller one', on(SEATS, 'LT', 3), false, false],
    ['multi-select contains one of its options', on(MODULES, 'CONTAINS', 'costos'), true, false],
    ['multi-select contains another option', on(MODULES, 'CONTAINS', 'obras'), false, false],
  ])('%s: with values %s, without %s', (_, condition, expected, expectedEmpty) => {
    expect(matchesConditions({ all: [condition], any: [] }, withValues)).toBe(expected);
    expect(matchesConditions({ all: [condition], any: [] }, empty)).toBe(expectedEmpty);
  });

  it.each<[string, AutomationCondition]>([
    ['a select compared as a number', on(PROJECT, 'GT', 1)],
    ['a select that "contains"', on(PROJECT, 'CONTAINS', 'obra-1')],
    ['a select is a checkbox value', on(PROJECT, 'IS_NOT', true)],
    ['a number compared with a text', on(SEATS, 'IS_NOT', '12')],
    ['a number "is not" (not an operator of a number)', on(SEATS, 'IS_NOT', 3)],
    ['a multi-select "is"', on(MODULES, 'IS', 'planos')],
    ['a multi-select "is not"', on(MODULES, 'IS_NOT', 'obras')],
    ['a checkbox greater than', on(URGENT, 'GT', 0)],
  ])('never holds for an operator or a value its type does not take: %s', (_, condition) => {
    expect(matchesConditions({ all: [condition], any: [] }, withValues)).toBe(false);
    expect(matchesConditions({ all: [condition], any: [] }, empty)).toBe(false);
  });

  it('never holds on a field the facts do not carry (archived since the rule was saved, or never usable): not even "is not"', () => {
    expect(matchesConditions({ all: [on(ARCHIVED, 'IS_NOT', 'obra-1')], any: [] }, withValues)).toBe(false);
    expect(matchesConditions({ all: [], any: [on(ARCHIVED, 'IS', 'obra-1'), on(PROJECT, 'IS', 'obra-1')] }, withValues)).toBe(true);
  });
});

// ADR-0148 §4: what the trial of a rule shows beside each condition, by id or code.
describe('actualOf', () => {
  const FIELD = '00000000-0000-7000-8000-00000000f101';
  it.each<[string, AutomationCondition, unknown]>([
    ['the channel', { field: 'CHANNEL', operator: 'IS', value: 'WEB' }, 'EMAIL'],
    ['the topic', { field: 'TOPIC', operator: 'IS', value: OTHER_TOPIC }, TOPIC],
    ['nobody as the assignee', { field: 'ASSIGNEE', operator: 'IS', value: ADA }, null],
    ['every tag of the ticket', { field: 'TICKET_TAG', operator: 'IS', value: CHURN }, [SALES]],
    ['every tag of its company', { field: 'COMPANY_TAG', operator: 'IS', value: SALES }, [CHURN]],
    ['the category of its status', { field: 'STATUS_CATEGORY', operator: 'IS', value: 'SOLVED' }, 'OPEN'],
    ['how a clock stands', { field: 'SLA', clock: 'FIRST_RESPONSE', operator: 'IS', value: 'AT_RISK' }, 'BREACHED'],
    ['a clock of a ticket with no SLA', { field: 'SLA', clock: 'RESOLUTION', operator: 'IS', value: 'AT_RISK' }, null],
  ])('answers %s', (_, condition, actual) => {
    expect(actualOf(condition, facts())).toEqual(actual);
  });

  it('answers the value of a custom field, and an unchecked checkbox as false', () => {
    const custom = (type: 'SELECT' | 'CHECKBOX', value: string | null) => facts({ customFields: [{ fieldId: FIELD, type, value }] });
    const condition: AutomationCondition = { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: 'obra-1' };
    expect(actualOf(condition, custom('SELECT', 'obra-2'))).toBe('obra-2');
    expect(actualOf(condition, custom('SELECT', null))).toBeNull();
    expect(actualOf({ ...condition, value: true }, custom('CHECKBOX', null))).toBe(false);
  });

  it('answers nothing for what the ticket does not have at all: a clock it does not measure, a custom field that is gone', () => {
    expect(actualOf({ field: 'SLA', clock: 'FIRST_RESPONSE', operator: 'IS_NOT', value: 'BREACHED' }, facts({ sla: { RESOLUTION: null } }))).toBeUndefined();
    expect(actualOf({ field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS_NOT', value: 'x' }, facts())).toBeUndefined();
  });
});
