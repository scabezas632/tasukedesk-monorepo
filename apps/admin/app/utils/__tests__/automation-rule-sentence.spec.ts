import type { AutomationAction, AutomationCondition, AutomationTrigger, CustomField, ProductAlias } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n, setLocale } from '../../test-support/setup';
import { createLookup, EMPTY_DIRECTORY } from '../directory';
import type { Directory } from '../directory';
import { sayAutomationRule, sayAutomationRuleInGroup } from '../automation-rule-sentence';

const directory = {
  ...EMPTY_DIRECTORY,
  statuses: [
    { id: 'waiting', name: 'Esperando datos', category: 'WAITING_CUSTOMER', archived: false },
    { id: 'old', name: 'En pausa', category: 'ON_HOLD', archived: true },
  ],
  topics: [
    { id: 'billing', name: 'Facturación', archived: false, parentTopicId: null, depth: 1 },
    { id: 'refund', name: 'Devoluciones', archived: false, parentTopicId: 'billing', depth: 2 },
  ],
  teams: [{ id: 'tech', name: 'Tecnología' }],
  agents: [
    { id: 'grace', displayName: 'Grace Hopper', active: true },
    { id: 'alan', displayName: 'Alan Turing', active: false },
  ],
  companies: [{ id: 'acme', name: 'Acme' }],
  tags: [{ id: 'vip', name: 'VIP', archived: false }, { id: 'beta', name: 'Beta', archived: false }],
} as unknown as Directory;
const names = {
  lookup: createLookup(directory),
  aliases: [{ id: 'web', label: 'Web', groupId: 'g', groupName: 'iBuilder', available: true }] as unknown as ProductAlias[],
  customFields: [
    { id: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Profesional' }, { value: 'basic', label: 'Básico' }] },
    { id: 'seats', label: 'Puestos', type: 'NUMBER', options: [] },
    { id: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'crm', label: 'CRM' }] },
    { id: 'blocked', label: 'Bloquea', type: 'CHECKBOX', options: [] },
  ] as unknown as CustomField[],
};
const words = () => ({ t: (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {}), locale: i18n.global.locale.value });

const created: AutomationTrigger = { type: 'EVENT', event: 'TICKET_CREATED' };
const high: AutomationAction = { type: 'SET_PRIORITY', priority: 'HIGH' };
const say = (parts: { trigger?: AutomationTrigger; all?: AutomationCondition[]; any?: AutomationCondition[]; actions?: AutomationAction[] }): string =>
  sayAutomationRule({ trigger: parts.trigger ?? created, conditions: { all: parts.all ?? [], any: parts.any ?? [] }, actions: parts.actions ?? [high] }, names, words());
/** What a rule with this one condition, or this one action, says about it. */
const condition = (one: AutomationCondition): string => /, si (.*), entonces cambia la prioridad a Alta\.$/.exec(say({ all: [one] }))?.[1] ?? say({ all: [one] });
const action = (one: AutomationAction): string => /^Cuando se crea un ticket, (.*?)\.?$/.exec(say({ actions: [one] }))?.[1] ?? say({ actions: [one] });

afterEach(() => setLocale('es'));

describe('the sentence of an automation rule', () => {
  it('says the whole rule: when, if and then', () => {
    const rule = {
      all: [{ field: 'TOPIC', operator: 'IS', value: 'billing' }, { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }],
      any: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
      actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }, { type: 'SET_ASSIGNEE', agentId: 'grace' }, { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'x' }],
    } satisfies Parameters<typeof say>[0];
    expect(say(rule)).toBe(
      'Cuando se crea un ticket, si el tema es Facturación, el canal es correo y la prioridad es Alta o Urgente, entonces cambia la prioridad a Urgente, lo asigna a Grace Hopper y avisa al equipo dueño.',
    );
    setLocale('en');
    expect(say(rule)).toBe(
      'When a ticket is created, if the topic is Facturación, the channel is email, and the priority is High or Urgent, then set the priority to Urgent, assign it to Grace Hopper, and notify the owner team.',
    );
  });

  it('says the trigger «Se deriva a un equipo»', () => {
    expect(say({ trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: 'tech' }] })).toBe('Cuando se deriva a un equipo, si el equipo de la derivación es Tecnología, entonces cambia la prioridad a Alta.');
  });

  it('says the trigger «Se abre una solicitud interna» and the product of the request', () => {
    const product = { ...names, products: [{ id: 'tech-product', name: 'Tecnología' }] };
    const trigger: AutomationTrigger = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };
    const on = (value: string): AutomationCondition => ({ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value });
    const rule = { trigger, conditions: { all: [on('tech-product')], any: [] }, actions: [high] };
    expect(sayAutomationRule(rule, product, words())).toBe('Cuando se abre una solicitud interna, si el producto de la solicitud no es Tecnología, entonces cambia la prioridad a Alta.');
    expect(sayAutomationRule({ ...rule, conditions: { all: [on('gone')], any: [] } }, product, words())).toContain('el producto de la solicitud no es (ya no disponible)');
    expect(sayAutomationRule(rule, names, words())).toContain('cumple una condición sobre el producto de la solicitud');
  });

  it('says the trigger «Termina el ticket de origen» and the state of the origin ticket', () => {
    const trigger: AutomationTrigger = { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' };
    const on = (operator: 'IS' | 'IS_NOT', value: 'SOLVED' | 'CLOSED' | 'DISCARDED'): AutomationCondition => ({ field: 'ORIGIN_TICKET_STATE', operator, value });
    expect(say({ trigger })).toBe('Cuando termina el ticket de origen, cambia la prioridad a Alta.');
    expect(say({ trigger, all: [on('IS', 'DISCARDED')] })).toBe('Cuando termina el ticket de origen, si el estado del ticket de origen es descartado, entonces cambia la prioridad a Alta.');
    expect(say({ trigger, all: [on('IS_NOT', 'SOLVED')] })).toContain('el estado del ticket de origen no es resuelto');
  });

  it('goes straight to what it does when it has no conditions', () => {
    expect(say({})).toBe('Cuando se crea un ticket, cambia la prioridad a Alta.');
  });

  describe('in a group of rules with the same trigger', () => {
    const inGroup = (rule: Partial<Parameters<typeof sayAutomationRuleInGroup>[0]>): string =>
      sayAutomationRuleInGroup({ trigger: created, conditions: { all: [], any: [] }, actions: [high], ...rule }, names, words());
    const email = { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }], any: [] } satisfies Parameters<typeof inGroup>[0]['conditions'];
    const waiting: AutomationTrigger = { type: 'TIME', after: { amount: 2, unit: 'DAYS' }, status: { category: 'WAITING_CUSTOMER', statusId: null } };

    it('leaves out the event, which the group says, and says when it reaches every ticket', () => {
      expect(inGroup({ conditions: email })).toBe('Si el canal es correo: cambia la prioridad a Alta.');
      expect(inGroup({})).toBe('A todos los tickets: cambia la prioridad a Alta.');
    });

    it('says the time of each rule, which differs from one to the next', () => {
      expect(inGroup({ trigger: waiting })).toBe('Tras 2 días en Esperando al cliente: cambia la prioridad a Alta.');
      expect(inGroup({ trigger: waiting, conditions: email })).toBe('Tras 2 días en Esperando al cliente, si el canal es correo: cambia la prioridad a Alta.');
    });
  });

  it.each([
    [{ category: 'WAITING_CUSTOMER', statusId: null }, 'Tras 2 días en Esperando al cliente'],
    [{ category: 'WAITING_CUSTOMER', statusId: 'waiting' }, 'Tras 2 días en Esperando datos'],
    [null, 'Tras 2 días en el estado actual'],
  ] as const)('says the time of a rule and its scope %j, by its exact status when it names one', (status, start) => {
    expect(say({ trigger: { type: 'TIME', after: { amount: 48, unit: 'HOURS' }, status } })).toBe(`${start}, cambia la prioridad a Alta.`);
  });

  it('says a rule without actions does nothing', () => {
    expect(say({ actions: [] })).toBe('Cuando se crea un ticket, no hace nada.');
  });

  describe('its conditions', () => {
    it.each<[AutomationCondition, string]>([
      [{ field: 'CHANNEL', operator: 'IS_NOT', value: 'WEB' }, 'el canal no es web'],
      [{ field: 'ORIGIN', operator: 'IS', value: 'FOLLOW_UP' }, 'el origen es Seguimiento'],
      [{ field: 'TOPIC', operator: 'IS', value: 'refund' }, 'el tema es Facturación › Devoluciones'],
      [{ field: 'TOPIC', operator: 'IS', value: null }, 'no tiene tema'],
      [{ field: 'TOPIC', operator: 'IS_NOT', value: null }, 'tiene tema'],
      [{ field: 'PRIORITY', operator: 'IS_NOT', value: 'LOW' }, 'la prioridad no es Baja'],
      [{ field: 'ASSIGNEE', operator: 'IS', value: 'grace' }, 'el responsable es Grace Hopper'],
      [{ field: 'ASSIGNEE', operator: 'IS', value: null }, 'no tiene responsable'],
      [{ field: 'ASSIGNEE', operator: 'IS_NOT', value: null }, 'tiene responsable'],
      [{ field: 'OWNER_TEAM', operator: 'IS', value: 'tech' }, 'el equipo dueño es Tecnología'],
      [{ field: 'ESCALATION_TEAM', operator: 'IS', value: 'tech' }, 'el equipo de la derivación es Tecnología'],
      [{ field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: 'tech' }, 'el equipo de la derivación no es Tecnología'],
      [{ field: 'COMPANY', operator: 'IS_NOT', value: 'acme' }, 'la empresa no es Acme'],
      [{ field: 'COMPANY', operator: 'IS', value: null }, 'no tiene empresa'],
      [{ field: 'COMPANY', operator: 'IS_NOT', value: null }, 'tiene empresa'],
      [{ field: 'SLA', clock: 'FIRST_RESPONSE', operator: 'IS', value: 'BREACHED' }, 'el SLA de primera respuesta está vencido'],
      [{ field: 'SLA', clock: 'RESOLUTION', operator: 'IS_NOT', value: 'ON_TIME' }, 'el SLA de resolución no está a tiempo'],
      [{ field: 'STATUS_CATEGORY', operator: 'IS', value: 'ON_HOLD' }, 'la categoría de estado es En espera'],
      [{ field: 'STATUS', operator: 'IS', value: 'waiting' }, 'el estado es Esperando datos'],
      [{ field: 'TICKET_TAG', operator: 'IS', value: 'vip' }, 'el ticket tiene la etiqueta VIP'],
      [{ field: 'TICKET_TAG', operator: 'IS_NOT', value: 'vip' }, 'el ticket no tiene la etiqueta VIP'],
      [{ field: 'COMPANY_TAG', operator: 'IS', value: 'vip' }, 'la empresa tiene la etiqueta VIP'],
      [{ field: 'COMPANY_TAG', operator: 'IS_NOT', value: 'vip' }, 'la empresa no tiene la etiqueta VIP'],
      [{ field: 'ALIAS', operator: 'IS', value: 'web' }, 'el alias es Web · iBuilder'],
      [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }, 'faltan campos obligatorios del cliente'],
      [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'COMPLETE' }, 'no faltan campos obligatorios del cliente'],
      [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' }, 'faltan campos obligatorios del cliente'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'plan', operator: 'IS', value: 'pro' }, '«Plan» es Profesional'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'plan', operator: 'IS_NOT', value: 'pro' }, '«Plan» no es Profesional'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'seats', operator: 'GT', value: 10 }, '«Puestos» es mayor que 10'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'seats', operator: 'LT', value: 3 }, '«Puestos» es menor que 3'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'modules', operator: 'CONTAINS', value: 'crm' }, '«Módulos» incluye CRM'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'blocked', operator: 'IS', value: true }, '«Bloquea» está marcado'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'blocked', operator: 'IS_NOT', value: true }, '«Bloquea» no está marcado'],
      [{ field: 'CUSTOM_FIELD', fieldId: 'blocked', operator: 'IS', value: false }, '«Bloquea» no está marcado'],
    ])('says %j', (one, text) => {
      expect(condition(one)).toBe(text);
    });

    it('joins the values of one field among the alternatives, and no others', () => {
      const tag = (value: string, operator: 'IS' | 'IS_NOT' = 'IS'): AutomationCondition => ({ field: 'TICKET_TAG', operator, value });
      expect(say({ any: [tag('vip'), tag('beta')] })).toContain('si el ticket tiene la etiqueta VIP o Beta,');
      // «not A or not B» is true for nearly every ticket: said as it is, never as «neither A nor B».
      expect(say({ any: [tag('vip', 'IS_NOT'), tag('beta', 'IS_NOT')] })).toContain('si el ticket no tiene la etiqueta VIP o el ticket no tiene la etiqueta Beta,');
      expect(say({ any: [{ field: 'SLA', clock: 'FIRST_RESPONSE', operator: 'IS', value: 'BREACHED' }, { field: 'SLA', clock: 'RESOLUTION', operator: 'IS', value: 'BREACHED' }] })).toContain(
        'si el SLA de primera respuesta está vencido o el SLA de resolución está vencido,',
      );
      expect(say({ any: [{ field: 'TOPIC', operator: 'IS', value: 'billing' }, { field: 'TOPIC', operator: 'IS', value: null }] })).toContain('si el tema es Facturación o no tiene tema,');
      expect(say({ all: [tag('vip'), tag('beta')] })).toContain('si el ticket tiene la etiqueta VIP y el ticket tiene la etiqueta Beta,');
    });

    it('keeps the alternatives apart from what must always hold', () => {
      expect(
        say({ all: [{ field: 'TOPIC', operator: 'IS', value: 'billing' }], any: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'PRIORITY', operator: 'IS', value: 'HIGH' }] }),
      ).toContain('si el tema es Facturación, y además el canal es correo o la prioridad es Alta,');
    });
  });

  describe('its actions', () => {
    it.each<[AutomationAction, string]>([
      [{ type: 'SET_ASSIGNEE', agentId: null }, 'lo deja sin asignar'],
      [{ type: 'SET_TOPIC', topicId: 'refund' }, 'cambia el tema a Facturación › Devoluciones'],
      [{ type: 'SET_STATUS', statusId: 'waiting' }, 'cambia el estado a Esperando datos'],
      [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }, 'lo pasa a Cerrado'],
      [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'secreto' } }, 'deja una nota interna'],
      [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: 'q' } }, 'deja una nota interna'],
      [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'x' }, 'avisa al responsable'],
      [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: 'tech' }, text: 'x' }, 'avisa al equipo Tecnología'],
      [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: ['grace', 'alan'] }, text: 'x' }, 'avisa a Grace Hopper y Alan Turing (inactivo)'],
      [{ type: 'SEND_CUSTOMER_NOTICE', template: 'x' }, 'envía un aviso al cliente'],
      [{ type: 'ADD_TICKET_TAG', tagId: 'vip' }, 'agrega la etiqueta VIP'],
      [{ type: 'REMOVE_TICKET_TAG', tagId: 'vip' }, 'quita la etiqueta VIP'],
    ])('says %j', (one, text) => {
      expect(action(one)).toBe(text);
    });
  });

  describe('what it cannot name', () => {
    it('marks what was archived and what is gone, and never shows an id', () => {
      expect(condition({ field: 'STATUS', operator: 'IS', value: 'old' })).toBe('el estado es En pausa (archivado)');
      expect(condition({ field: 'TOPIC', operator: 'IS', value: 'gone-id' })).toBe('el tema es (ya no disponible)');
      expect(condition({ field: 'OWNER_TEAM', operator: 'IS', value: 'gone-id' })).toBe('el equipo dueño es (ya no disponible)');
      expect(action({ type: 'SET_ASSIGNEE', agentId: 'gone-id' })).toBe('lo asigna a (ya no disponible)');
      expect(action({ type: 'ADD_TICKET_TAG', tagId: 'gone-id' })).toBe('agrega la etiqueta (ya no disponible)');
    });

    it('does not name an alias or a form field that is not loaded, nor the value stored for it', () => {
      const of = (one: AutomationCondition) =>
        sayAutomationRuleInGroup({ trigger: created, conditions: { all: [one], any: [] }, actions: [high] }, { lookup: names.lookup, aliases: undefined, customFields: undefined }, words());
      expect(of({ field: 'ALIAS', operator: 'IS', value: 'web' })).toBe('Si cumple una condición sobre el alias: cambia la prioridad a Alta.');
      expect(of({ field: 'CUSTOM_FIELD', fieldId: 'plan', operator: 'IS', value: 'pro' })).toBe('Si cumple una condición sobre un campo del formulario: cambia la prioridad a Alta.');
      expect(condition({ field: 'CUSTOM_FIELD', fieldId: 'gone-id', operator: 'IS', value: 'pro' })).toBe('cumple una condición sobre un campo del formulario');
    });

    it('leaves a gap for what is still to be chosen while the rule is written', () => {
      expect(condition({ field: 'OWNER_TEAM', operator: 'IS', value: '' })).toBe('el equipo dueño es …');
      expect(condition({ field: 'CUSTOM_FIELD', fieldId: 'seats', operator: 'GT', value: Number.NaN })).toBe('«Puestos» es mayor que …');
      expect(action({ type: 'SET_TOPIC', topicId: '' })).toBe('cambia el tema a …');
      expect(action({ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: '' })).toBe('avisa a …');
    });

    it('ends in the gap itself when that is the last thing said, with no full stop after it', () => {
      expect(say({ actions: [{ type: 'SET_TOPIC', topicId: '' }] })).toBe('Cuando se crea un ticket, cambia el tema a …');
      expect(say({ actions: [{ type: 'SET_TOPIC', topicId: '' }, high] })).toBe('Cuando se crea un ticket, cambia el tema a … y cambia la prioridad a Alta.');
    });

    it('says there is something else when the API knows a condition or an action this panel does not', () => {
      expect(condition({ field: 'MOON', operator: 'IS', value: 'full' } as unknown as AutomationCondition)).toBe('cumple otra condición');
      expect(action({ type: 'DANCE' } as unknown as AutomationAction)).toBe('aplica otra acción');
    });
  });
});
