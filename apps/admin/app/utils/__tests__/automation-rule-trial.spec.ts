import type { AutomationAction, AutomationCondition, AutomationRule, AutomationRuleTrial, AutomationTrigger, CustomField, ProductAlias } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { i18n } from '../../test-support/setup';
import { createLookup, EMPTY_DIRECTORY } from '../directory';
import type { Directory } from '../directory';
import { sayTrial } from '../automation-rule-trial';

const copy = es.config.automations.trial;
const words = { t: (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {}), te: (key: string) => i18n.global.te(key), locale: 'es' };
const directory = {
  ...EMPTY_DIRECTORY,
  statuses: [{ id: 'solved', name: 'Resuelto', category: 'SOLVED', archived: false }],
  topics: [{ id: 'billing', name: 'Facturación', archived: false, parentTopicId: null, depth: 1 }],
  teams: [{ id: 'desk', name: 'Mesa de ayuda' }],
  agents: [{ id: 'grace', displayName: 'Grace Hopper', active: true }],
  companies: [{ id: 'acme', name: 'Acme' }],
  tags: [{ id: 'vip', name: 'VIP', archived: false }, { id: 'beta', name: 'Beta', archived: false }],
} as unknown as Directory;
const names = {
  lookup: createLookup(directory),
  aliases: [{ id: 'web', label: 'Web', groupId: 'g', groupName: 'iBuilder', available: true }] as unknown as ProductAlias[],
  customFields: [
    { id: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Profesional' }, { value: 'basic', label: 'Básico' }] },
    { id: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'crm', label: 'CRM' }, { value: 'erp', label: 'ERP' }] },
    { id: 'seats', label: 'Puestos', type: 'NUMBER', options: [] },
    { id: 'blocked', label: 'Bloquea', type: 'CHECKBOX', options: [] },
  ] as unknown as CustomField[],
};
const now = Date.parse('2026-12-14T15:00:00Z');
const created: AutomationTrigger = { type: 'EVENT', event: 'TICKET_CREATED' };
const high: AutomationAction = { type: 'SET_PRIORITY', priority: 'HIGH' };
const say = (
  rule: { trigger?: AutomationTrigger; all?: AutomationCondition[]; any?: AutomationCondition[]; actions?: AutomationAction[] },
  answer: { applies?: boolean; time?: AutomationRuleTrial['time']; all?: AutomationRuleTrial['conditions']['all']; any?: AutomationRuleTrial['conditions']['any']; actions?: AutomationRuleTrial['actions'] },
) =>
  sayTrial(
    { trigger: rule.trigger ?? created, conditions: { all: rule.all ?? [], any: rule.any ?? [] }, actions: rule.actions ?? [high] },
    { ticket: { id: 't', number: 'IBU-1', subject: null }, applies: answer.applies ?? true, time: answer.time ?? null, conditions: { all: answer.all ?? [], any: answer.any ?? [] }, actions: answer.actions ?? [] },
    names,
    words,
    now,
  );

describe('what a trial found, condition by condition', () => {
  it('says each condition in the words of the rule, whether it holds and what the ticket has', () => {
    const { checks } = say(
      { all: [{ field: 'TOPIC', operator: 'IS', value: 'billing' }], any: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }] },
      { all: [{ holds: false, actual: null }], any: [{ holds: true, actual: 'HIGH' }] },
    );
    expect(checks).toEqual([
      { holds: false, stops: true, text: 'El tema es Facturación', actual: 'Sin tema' },
      { holds: true, stops: false, text: 'Alternativa: La prioridad es Alta', actual: 'Alta' },
    ]);
  });

  it('holds an alternative against the rule only when no other holds', () => {
    const any: AutomationCondition[] = [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'CHANNEL', operator: 'IS', value: 'API' }];
    const stops = (one: boolean, other: boolean) => say({ any }, { any: [{ holds: one, actual: 'API' }, { holds: other, actual: 'API' }] }).checks.map((check) => check.stops);
    expect([stops(false, true), stops(false, false)]).toEqual([[false, false], [true, true]]);
  });

  it.each<[AutomationCondition, AutomationRuleTrial['conditions']['all'][number]['actual'], string]>([
    [{ field: 'CHANNEL', operator: 'IS', value: 'WEB' }, 'EMAIL', 'correo'],
    [{ field: 'ORIGIN', operator: 'IS', value: 'SPLIT' }, 'NEW', 'Solicitud nueva'],
    [{ field: 'TOPIC', operator: 'IS', value: null }, 'billing', 'Facturación'],
    [{ field: 'ASSIGNEE', operator: 'IS', value: null }, 'grace', 'Grace Hopper'],
    [{ field: 'ASSIGNEE', operator: 'IS', value: 'grace' }, null, 'Sin asignar'],
    [{ field: 'OWNER_TEAM', operator: 'IS', value: 'other' }, 'desk', 'Mesa de ayuda'],
    [{ field: 'ESCALATION_TEAM', operator: 'IS', value: 'other' }, 'desk', 'Mesa de ayuda'],
    [{ field: 'COMPANY', operator: 'IS', value: null }, 'acme', 'Acme'],
    [{ field: 'COMPANY', operator: 'IS', value: 'acme' }, null, 'Sin empresa'],
    [{ field: 'COMPANY', operator: 'IS', value: 'acme' }, 'gone', '(ya no disponible)'],
    [{ field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'BREACHED' }, 'ON_TIME', 'A tiempo'],
    [{ field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'BREACHED' }, null, copy.none.SLA],
    [{ field: 'SLA', operator: 'IS', clock: 'FIRST_RESPONSE', value: 'BREACHED' }, undefined, copy.absent],
    [{ field: 'STATUS_CATEGORY', operator: 'IS', value: 'OPEN' }, 'SOLVED', 'Resuelto'],
    [{ field: 'STATUS', operator: 'IS', value: 'other' }, 'solved', 'Resuelto'],
    [{ field: 'TICKET_TAG', operator: 'IS', value: 'vip' }, ['vip', 'beta'], 'VIP y Beta'],
    [{ field: 'COMPANY_TAG', operator: 'IS', value: 'vip' }, [], copy.none.TAGS],
    [{ field: 'ALIAS', operator: 'IS', value: 'other' }, 'web', 'Web · iBuilder'],
    [{ field: 'ALIAS', operator: 'IS', value: 'web' }, null, copy.none.ALIAS],
    [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }, 'COMPLETE', 'Completos'],
    [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'COMPLETE' }, 'MISSING', 'Faltan'],
    [{ field: 'CUSTOM_FIELD', fieldId: 'plan', operator: 'IS', value: 'pro' }, 'basic', 'Básico'],
    [{ field: 'CUSTOM_FIELD', fieldId: 'plan', operator: 'IS', value: 'pro' }, null, copy.none.CUSTOM_FIELD],
    [{ field: 'CUSTOM_FIELD', fieldId: 'modules', operator: 'CONTAINS', value: 'crm' }, ['crm', 'erp'], 'CRM y ERP'],
    [{ field: 'CUSTOM_FIELD', fieldId: 'modules', operator: 'CONTAINS', value: 'crm' }, [], copy.none.CUSTOM_FIELD],
    [{ field: 'CUSTOM_FIELD', fieldId: 'seats', operator: 'GT', value: 10 }, 3, '3'],
    [{ field: 'CUSTOM_FIELD', fieldId: 'blocked', operator: 'IS', value: true }, false, 'Sin marcar'],
  ])('%j: a ticket with %j reads «%s»', (condition, actual, said) => {
    expect(say({ all: [condition] }, { all: [{ holds: false, ...(actual === undefined ? {} : { actual }) }] }).checks[0]?.actual).toBe(said);
  });

  it('checks the status and the time of a rule by time before its conditions', () => {
    const trigger: AutomationTrigger = { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: null } };
    const time = { inStatus: true, longEnough: false, statusId: 'solved', statusCategory: 'SOLVED', statusEnteredAt: '2026-12-13T12:00:00Z' } as const;
    const said = say({ trigger }, { applies: false, time });
    expect(said.checks).toEqual([{ holds: false, stops: true, text: 'Tras 4 días en Resuelto', actual: expect.stringMatching(/^Resuelto desde ayer, \d\d:00$/) as string }]);
    expect(said.supposes).toBeUndefined();
    expect(say({ trigger }, { time: { ...time, longEnough: true } }).checks[0]?.holds).toBe(true);
    expect(say({ trigger }, { time: { ...time, inStatus: false, longEnough: true } }).checks[0]?.holds).toBe(false);
  });

  it('says what it supposes for a rule by event', () => {
    expect(say({}, {}).supposes).toBe('Se prueba como si acabara de ocurrir esto: «Se crea un ticket».');
  });
});

describe('what a trial found, action by action', () => {
  it.each([
    ['NO_MISSING_FIELDS', 'Al ticket no le falta ningún campo obligatorio de los que completa el cliente.'],
    ['ALREADY_REQUESTED', 'Ya se le pidieron al cliente todos los campos que faltan en este ticket.'],
    ['LINK_UNAVAILABLE', 'No se puede crear el enlace para completar los campos: falta configurar la clave de sellado de la instalación.'],
  ])('says why a notice that asks for the missing fields would not leave: %s', (code, reason) => {
    const said = say({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta: {{ticket.missingFields}}' }] }, { actions: [{ type: 'SEND_CUSTOMER_NOTICE', outcome: 'REFUSED', code }] });
    expect(said.actions).toMatchObject([{ outcome: 'REFUSED', reason }]);
  });

  it('says the change, that the ticket already is so, what it would do besides, or why it could not', () => {
    const actions: AutomationAction[] = [high, { type: 'SET_ASSIGNEE', agentId: 'grace' }, { type: 'ADD_TICKET_TAG', tagId: 'vip' }, { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' }];
    const said = say(
      { actions },
      {
        actions: [
          { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } },
          { type: 'SET_ASSIGNEE', outcome: 'UNCHANGED', change: { from: 'grace', to: 'grace' } },
          { type: 'ADD_TICKET_TAG', outcome: 'DONE' },
          { type: 'SEND_CUSTOMER_NOTICE', outcome: 'REFUSED', code: 'NOT_EMAIL' },
        ],
      },
    );
    expect(said.actions).toEqual([
      { what: 'Prioridad', change: { from: 'Normal', to: 'Alta' }, outcome: 'DONE' },
      { what: 'El responsable ya es Grace Hopper', outcome: 'UNCHANGED' },
      { what: 'Agrega la etiqueta VIP', outcome: 'DONE' },
      { what: 'Envía un aviso al cliente', outcome: 'REFUSED', reason: es.config.automations.refusal.NOT_EMAIL },
    ]);
  });
});

describe('the product of an internal request in a trial (ADR-0151 §4)', () => {
  const tried = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: 'tech' }], any: [] }, actions: [] } as unknown as AutomationRule;
  const sayWith = (actual: AutomationRuleTrial['conditions']['all'][number]) =>
    sayTrial(tried, { ticket: { id: 't', number: 'IBU-1', subject: 'S' }, applies: false, time: null, conditions: { all: [actual], any: [] }, actions: [] }, { ...names, products: [{ id: 'tech', name: 'Tecnología' }] }, words, now).checks;

  it('names the product the request went to, and says there is none when the trial was not asked', () => {
    expect(sayWith({ holds: false, actual: 'tech' })).toEqual([{ holds: false, stops: true, text: 'El producto de la solicitud es Tecnología', actual: 'Tecnología' }]);
    expect(sayWith({ holds: false })[0]?.actual).toBe(copy.absent);
  });
});

describe('the state of the origin ticket in a trial (ADR-0154 §6)', () => {
  const tried = { trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] }, actions: [] } as unknown as AutomationRule;
  const sayWith = (actual: AutomationRuleTrial['conditions']['all'][number]) =>
    sayTrial(tried, { ticket: { id: 't', number: 'IBU-1', subject: 'S' }, applies: false, time: null, conditions: { all: [actual], any: [] }, actions: [] }, names, words, now).checks;

  it('names the state the origin ticket was tried in, and says there is none when the trial was not asked', () => {
    expect(sayWith({ holds: false, actual: 'CLOSED' })).toEqual([{ holds: false, stops: true, text: 'El estado del ticket de origen es resuelto', actual: 'Cerrado' }]);
    expect(sayWith({ holds: false })[0]?.actual).toBe(copy.absent);
  });
});
