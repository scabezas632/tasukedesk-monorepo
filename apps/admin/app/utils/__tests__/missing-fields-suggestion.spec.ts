import type { AutomationCondition, AutomationRule, Topic } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { emailAskOf, emailLineOf, openingOf, missingFieldsSuggestion, suggestionQuery, topicsWithUnaskedFields, withoutSuggestion } from '../missing-fields-suggestion';
import { aCatalog, aField } from './custom-field-fixtures';

const BILLING = '00000000-0000-7000-8000-0000000000a1';
const DAMAGE = '00000000-0000-7000-8000-0000000000a2';
const topic = (id: string, overrides: Partial<Topic> = {}): Topic => ({ id, name: id, productId: 'p', parentTopicId: null, depth: 1, archived: false, ...overrides });
const ASKING = 'Nos falta:\n{{ ticket.missingFields }}\n\nComplétalos aquí: {{ ticket.missingFieldsLink }}';
const aRule = (overrides: Partial<AutomationRule> = {}): AutomationRule => ({
  id: 'r1', productId: 'p', name: 'Pedir datos', enabled: true, position: 0, trigger: { type: 'EVENT', event: 'TOPIC_CHANGED' }, conditions: { all: [], any: [] },
  actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: ASKING }], stopProcessing: false, version: 3, createdAt: '2026-12-14T12:00:00.000Z', updatedAt: '2026-12-14T12:00:00.000Z', ...overrides,
});
const onTopic = (value: string, operator: 'IS' | 'IS_NOT' = 'IS'): AutomationCondition => ({ field: 'TOPIC', operator, value });
const byHand = (overrides: Partial<AutomationRule> = {}): AutomationRule => aRule({ id: 'hand', name: 'Datos de cobros', actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Envíanos la factura.' }], ...overrides });

/** ADR-0145 §4: what «Formulario» says about asking by e-mail, worked out from the rules and the form the panel already reads. */
describe('which fields are asked by e-mail', () => {
  it('are the ones only the person knows: never one with options of the product nor one the product suggests', () => {
    expect(emailAskOf(aField({ type: 'FILE' }))).toBe('ASKED');
    expect(emailAskOf(aField({ type: 'SELECT', options: [{ value: 'a', label: 'A' }] }))).toBe('ASKED');
    expect(emailAskOf(aField({ type: 'SELECT', source: 'HOST' }))).toBe('HOST');
    expect(emailAskOf(aField({ fill: 'SUGGESTED' }))).toBe('SUGGESTED');
  });
});

describe('what is suggested for a topic', () => {
  it('is a new rule when none names the missing fields nor writes when the topic changes', () => {
    expect(missingFieldsSuggestion([], BILLING)).toEqual({ kind: 'CREATE' });
    expect(missingFieldsSuggestion([aRule({ actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] })], BILLING)).toEqual({ kind: 'CREATE' });
    expect(missingFieldsSuggestion([byHand({ enabled: false })], BILLING)).toEqual({ kind: 'CREATE' });
  });

  it.each<[string, Partial<AutomationRule>]>([
    ['a rule for every topic', {}],
    ['a rule for this topic', { conditions: { all: [onTopic(BILLING)], any: [] } }],
    ['a rule for every topic but another one', { conditions: { all: [onTopic(DAMAGE, 'IS_NOT')], any: [] } }],
    ['a rule for one of several topics', { conditions: { all: [], any: [onTopic(DAMAGE), onTopic(BILLING)] } }],
    ['a rule on e-mail tickets that miss fields', { conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }], any: [] } }],
    ['a rule by time', { trigger: { type: 'TIME', after: { amount: 2, unit: 'DAYS' }, status: null } }],
  ])('is nothing when %s already asks', (_, rule) => {
    expect(missingFieldsSuggestion([byHand(), aRule(rule)], BILLING)).toBeUndefined();
  });

  // ADR-0145 §5: the rules saved before the link existed, or written by hand, ask with the list only.
  it('is adding the link to the rule that asks with the list only, unless another one that reaches the topic has it', () => {
    const listing = aRule({ id: 'list', actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta:\n{{ticket.missingFields}}' }] });
    expect(missingFieldsSuggestion([listing], BILLING)).toEqual({ kind: 'LINK', rule: listing });
    expect(missingFieldsSuggestion([listing, aRule()], BILLING)).toBeUndefined();
    const elsewhere = aRule({ conditions: { all: [onTopic(DAMAGE)], any: [] } });
    expect(missingFieldsSuggestion([elsewhere, listing], BILLING)).toEqual({ kind: 'LINK', rule: listing });
  });

  it('is nothing when a rule asks with the link alone', () => {
    expect(missingFieldsSuggestion([aRule({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Complétalos aquí: {{ticket.missingFieldsLink}}' }] })], BILLING)).toBeUndefined();
  });

  it.each<[string, Partial<AutomationRule>]>([
    ['another topic', { conditions: { all: [onTopic(DAMAGE)], any: [] } }],
    ['every topic but this one', { conditions: { all: [onTopic(BILLING, 'IS_NOT')], any: [] } }],
    ['some other topics', { conditions: { all: [], any: [onTopic(DAMAGE)] } }],
    ['another channel', { conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'WEB' }], any: [] } }],
    ['tickets with nothing missing', { conditions: { all: [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'COMPLETE' }], any: [] } }],
    ['new tickets, which have no topic yet', { trigger: { type: 'EVENT', event: 'TICKET_CREATED' } }],
  ])('is editing the rule that names them when it only reaches %s', (_, overrides) => {
    const rule = aRule(overrides);
    expect(missingFieldsSuggestion([rule], BILLING)).toEqual({ kind: 'TOPIC', rule });
  });

  it('is editing the rule that names them when it is off, and one that is on goes first', () => {
    const off = aRule({ id: 'off', enabled: false });
    const elsewhere = aRule({ id: 'elsewhere', conditions: { all: [onTopic(DAMAGE)], any: [] } });
    expect(missingFieldsSuggestion([byHand(), off], BILLING)).toEqual({ kind: 'OFF', rule: off });
    expect(missingFieldsSuggestion([off, elsewhere], BILLING)).toEqual({ kind: 'TOPIC', rule: elsewhere });
  });

  it('is editing the rule that already writes to the customer when the topic changes to this one', () => {
    const rule = byHand({ conditions: { all: [onTopic(BILLING)], any: [] } });
    expect(missingFieldsSuggestion([rule], BILLING)).toEqual({ kind: 'TEXT', rule });
    expect(missingFieldsSuggestion([rule], DAMAGE)).toEqual({ kind: 'CREATE' });
    expect(missingFieldsSuggestion([byHand({ trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' } })], BILLING)).toEqual({ kind: 'CREATE' });
  });
});

describe('the topics that miss a rule', () => {
  const invoice = aField({ id: 'f1', key: 'invoice', defaultRule: 'HIDDEN' });
  const project = aField({ id: 'f2', key: 'projectId', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
  const topics = [topic(BILLING), topic(DAMAGE), topic('old', { archived: true })];
  const catalog = aCatalog([invoice, project], [{ topicId: BILLING, fieldId: 'f1', rule: 'REQUIRED' }, { topicId: 'old', fieldId: 'f1', rule: 'REQUIRED' }]);

  it('are the ones in use that require a field the customer can answer and no rule asks for it', () => {
    expect([...topicsWithUnaskedFields(catalog, topics, []).keys()]).toEqual([BILLING]);
    expect(topicsWithUnaskedFields(catalog, topics, []).get(BILLING)).toEqual({ kind: 'CREATE' });
    expect(topicsWithUnaskedFields(catalog, topics, [aRule()]).size).toBe(0);
  });
});

/** ADR-0152 §7: the e-mail line of the topic in view, which says the rule that already asks or what to suggest. */
describe('the e-mail line of a topic', () => {
  const invoice = aField({ id: 'f1', key: 'invoice', defaultRule: 'HIDDEN' });
  const project = aField({ id: 'f2', key: 'projectId', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
  const optional = aField({ id: 'f3', key: 'note', defaultRule: 'OPTIONAL' });
  const topics = [topic(BILLING), topic(DAMAGE)];
  const catalog = aCatalog([invoice, project, optional], [{ topicId: BILLING, fieldId: 'f1', rule: 'REQUIRED' }]);

  it('names the enabled rule that reaches the topic and asks with the link, so nothing is suggested', () => {
    const asking = aRule();
    expect(emailLineOf(catalog, topics, [aRule({ id: 'off', enabled: false }), asking], BILLING)).toEqual({ kind: 'COVERED', rule: asking });
    expect(missingFieldsSuggestion([asking], BILLING)).toBeUndefined();
  });

  it('is the first rule with the link when several reach the topic, and not one that reaches another topic', () => {
    const elsewhere = aRule({ id: 'elsewhere', conditions: { all: [onTopic(DAMAGE)], any: [] } });
    const second = aRule({ id: 'second' });
    expect(emailLineOf(catalog, topics, [elsewhere, second], BILLING)).toEqual({ kind: 'COVERED', rule: second });
  });

  it('is the suggestion of the topic when no rule asks with the link, with the same kinds as before', () => {
    expect(emailLineOf(catalog, topics, [], BILLING)).toEqual({ kind: 'SUGGESTION', suggestion: { kind: 'CREATE' } });
    const off = aRule({ enabled: false });
    expect(emailLineOf(catalog, topics, [off], BILLING)).toEqual({ kind: 'SUGGESTION', suggestion: { kind: 'OFF', rule: off } });
    const listing = aRule({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}}' }] });
    expect(emailLineOf(catalog, topics, [listing], BILLING)).toEqual({ kind: 'SUGGESTION', suggestion: { kind: 'LINK', rule: listing } });
  });

  it('is nothing for a topic with no required field the customer can answer', () => {
    expect(emailLineOf(catalog, topics, [], DAMAGE)).toBeUndefined();
    expect(emailLineOf(catalog, topics, [aRule()], DAMAGE)).toBeUndefined();
  });

  it('agrees with the topics that miss a rule on which ones have something to suggest', () => {
    const missing = topicsWithUnaskedFields(catalog, topics, []);
    for (const { id } of topics) expect(emailLineOf(catalog, topics, [], id)?.kind === 'SUGGESTION').toBe(missing.has(id));
  });
});

describe('the rule the editor opens with, unsaved', () => {
  const query = suggestionQuery(BILLING);
  const open = (rules: readonly AutomationRule[], language: 'es' | 'en' = 'es') => openingOf(query, rules, language);

  it('is one rule for every topic, off, in the language of the customer', () => {
    const opening = open([]);
    expect(opening).toMatchObject({
      kind: 'CREATE',
      step: 'when',
      draft: {
        name: 'Pedir los datos que faltan', enabled: false, stopProcessing: false, trigger: { kind: 'EVENT', event: 'TOPIC_CHANGED' },
        conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }], any: [] },
      },
    });
    expect(opening?.ruleId).toBeUndefined();
    expect(opening?.draft.actions).toEqual([
      { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}: para avanzar con tu consulta {{ticket.number}} necesitamos estos datos:\n\n{{ticket.missingFields}}\n\nComplétalos aquí: {{ticket.missingFieldsLink}}\n\nTambién puedes responder a este correo.' },
    ]);
    const [notice] = open([], 'en')!.draft.actions;
    expect(notice).toMatchObject({ type: 'SEND_CUSTOMER_NOTICE', template: expect.stringMatching(/^Hi \{\{contact\.firstName\}\}[^]*\{\{ticket\.missingFields\}\}[^]*\{\{ticket\.missingFieldsLink\}\}/) as string });
  });

  it('is the rule as it is when it is only off', () => {
    const off = aRule({ enabled: false, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] } });
    expect(open([off])).toMatchObject({ kind: 'OFF', step: 'when', ruleId: 'r1', draft: { name: 'Pedir datos', conditions: off.conditions, actions: off.actions, trigger: { kind: 'EVENT', event: 'TOPIC_CHANGED' } } });
  });

  it('drops only what keeps the rule from the topic, and adds it to the topics of «alguna»', () => {
    const high: AutomationCondition = { field: 'PRIORITY', operator: 'IS', value: 'HIGH' };
    expect(open([aRule({ conditions: { all: [onTopic(DAMAGE), high], any: [] } })])?.step).toBe('if');
    expect(open([aRule({ conditions: { all: [onTopic(DAMAGE), high], any: [] } })])?.draft.conditions).toEqual({ all: [high], any: [] });
    expect(open([aRule({ conditions: { all: [high], any: [onTopic(DAMAGE)] } })])?.draft.conditions).toEqual({ all: [high], any: [onTopic(DAMAGE), onTopic(BILLING)] });
    expect(open([aRule({ trigger: { type: 'EVENT', event: 'TICKET_CREATED' } })])?.draft.trigger).toEqual({ kind: 'EVENT', event: 'TOPIC_CHANGED' });
  });

  it('keeps the text the admin wrote and adds the list and the link at its end, with the condition', () => {
    const rule = byHand({ conditions: { all: [onTopic(BILLING)], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'SEND_CUSTOMER_NOTICE', template: 'Envíanos la factura.' }] });
    expect(open([rule])).toMatchObject({
      kind: 'TEXT',
      step: 'action-1',
      ruleId: 'hand',
      draft: {
        conditions: { all: [onTopic(BILLING), { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }], any: [] },
        actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'SEND_CUSTOMER_NOTICE', template: 'Envíanos la factura.\n\n{{ticket.missingFields}}\n\nComplétalos aquí: {{ticket.missingFieldsLink}}' }],
      },
    });
  });

  it('adds the link at the end of the notice that lists the fields, in the language of the customer, and changes nothing else', () => {
    const welcome = { type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos tu consulta.' } as const;
    const rule = aRule({ conditions: { all: [onTopic(BILLING)], any: [] }, actions: [welcome, { type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta:\n{{ticket.missingFields}}' }] });
    expect(open([rule])).toEqual({
      kind: 'LINK',
      step: 'action-1',
      ruleId: 'r1',
      draft: expect.objectContaining({
        name: 'Pedir datos', conditions: rule.conditions,
        actions: [welcome, { type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta:\n{{ticket.missingFields}}\n\nComplétalos aquí: {{ticket.missingFieldsLink}}' }],
      }) as unknown,
    });
    expect(open([rule], 'en')?.draft.actions[1]).toEqual({ type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta:\n{{ticket.missingFields}}\n\nComplete them here: {{ticket.missingFieldsLink}}' });
  });

  it('is nothing for an address that suggests nothing, or once a rule already asks', () => {
    expect(openingOf({}, [], 'es')).toBeUndefined();
    expect(openingOf({ topic: BILLING }, [], 'es')).toBeUndefined();
    expect(openingOf({ ...query, topic: ['x', 'y'] }, [], 'es')).toBeUndefined();
    expect(open([aRule()])).toBeUndefined();
  });

  it('leaves the rest of the address as it was once opened, so a reload shows the list', () => {
    expect(withoutSuggestion({ ...query, product: 'p' })).toEqual({ product: 'p' });
  });
});
