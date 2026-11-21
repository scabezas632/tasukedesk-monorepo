import { automationRuleCreatedSchema, customFieldCreatedSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/**
 * ADR-0118 §13 (Q6) through the real app: rules decide on a ticket's custom field values, and «Campos modificados» runs them on each change of the values, once per
 * change through the outbox and the inbox of the automations consumer.
 */
describe('automation rules on custom fields through the app', () => {
  const world = configurationWorld();
  const { w } = world;
  let admin: Headers;

  beforeEach(async () => {
    await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_rule_runs', 'automation_ticket_tallies', 'custom_field_catalogs'].map((name) => w.connection.collection(name).deleteMany({})));
    admin = await world.productAdminOf(w.productA);
  });

  const addField = async (body: object): Promise<string> => customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/custom-fields`), admin).send(body).expect(201)).body).id;
  const postRule = (body: Record<string, unknown>) => w.as(w.http.post(`/v1/products/${w.productA}/automation-rules`), admin).send({ conditions: { all: [], any: [] }, stopProcessing: false, ...body });
  const createRule = async (body: Record<string, unknown>): Promise<string> => {
    const { id } = automationRuleCreatedSchema.parse((await postRule(body).expect(201)).body);
    await w.as(w.http.post(`/v1/products/${w.productA}/automation-rules/${id}/enable`), admin).expect(204);
    return id;
  };
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const ticket = async (ticketId: string) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
  const runsOf = (ruleId: string) => w.connection.collection('automation_rule_runs').find({ ruleId: toBinary(ruleId) }).toArray();
  const edit = (ticketId: string, values: object) => w.as(w.http.put(`/v1/tickets/${ticketId}/custom-fields`), w.agent(w.ada)).send({ values }).expect(200);

  it('runs a «Campos modificados» rule once per change of the values, when its custom field condition holds', async () => {
    const platform = await addField({ key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    const ruleId = await createRule({
      name: 'App urgente',
      trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' },
      conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId: platform, operator: 'IS', value: 'app' }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
    });
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { platform: 'web' } }).expect(201)).body as { id: string }).id;
    await settle();
    expect(await runsOf(ruleId)).toEqual([]); // opening the ticket is no change of its values

    await edit(ticketId, { platform: 'web' }); // the same value: nothing changed, no event
    await settle();
    expect(await runsOf(ruleId)).toEqual([]);

    await edit(ticketId, { platform: 'app' });
    await settle();
    await settle(); // a redelivery runs nothing again
    expect(await ticket(ticketId)).toMatchObject({ priority: 'URGENT' });
    const runs = await runsOf(ruleId);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ event: 'CUSTOM_FIELDS_CHANGED', actions: [{ type: 'SET_PRIORITY', outcome: 'DONE' }] });
  });

  it('refuses to save a condition on a context field the page reports, or with an operator its type does not take', async () => {
    const appVersion = await addField({ key: 'appVersion', label: 'Versión', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE' });
    const seats = await addField({ key: 'seats', label: 'Puestos', type: 'NUMBER' });
    const rule = (condition: object) => ({ name: 'x', trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' }, conditions: { all: [condition], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    expect(w.problem(await postRule(rule({ field: 'CUSTOM_FIELD', fieldId: appVersion, operator: 'IS', value: '4.2' })).expect(422))).toMatchObject({ code: 'AUTOMATION_RULE_CUSTOM_FIELD_UNAVAILABLE', field: 'conditions' });
    expect(w.problem(await postRule(rule({ field: 'CUSTOM_FIELD', fieldId: seats, operator: 'CONTAINS', value: '3' })).expect(422))).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'conditions' });
    await postRule(rule({ field: 'CUSTOM_FIELD', fieldId: seats, operator: 'GT', value: 3 })).expect(201);
  });

  it('runs a rule whose MULTI_SELECT condition «contains» an option, and fills its labels in a note (Q8)', async () => {
    const modules = await addField({ key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] });
    expect(w.problem(await postRule({ name: 'Mal', trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' }, conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId: modules, operator: 'IS', value: 'planos' }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }).expect(422))).toMatchObject({
      code: 'INVALID_AUTOMATION_RULE',
    });
    const ruleId = await createRule({
      name: 'Planos urgente',
      trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' },
      conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId: modules, operator: 'CONTAINS', value: 'planos' }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }, { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Módulos: {{ticket.fields.modules}}' } }],
    });
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { modules: ['costos'] } }).expect(201)).body as { id: string }).id;
    await edit(ticketId, { modules: ['costos'] }); // the same list: nothing changed, no event
    await settle();
    expect(await runsOf(ruleId)).toEqual([]);

    await edit(ticketId, { modules: ['costos', 'planos'] });
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ priority: 'URGENT' });
    expect(await runsOf(ruleId)).toHaveLength(1);
    const notes = ((await ticket(ticketId))['messages'] as Array<Record<string, unknown>>).filter((message) => message['visibility'] === 'INTERNAL');
    expect(notes.map((note) => note['body'])).toEqual(['Módulos: Costos, Planos']);
  });

  it('fills a note with the ticket\'s values by key, and refuses a customer notice that names a field the customer does not see', async () => {
    await addField({ key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
    await addField({ key: 'internalNote', label: 'Nota', type: 'TEXT', visibleToCustomer: false });
    const notice = { name: 'Aviso', trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Nota: {{ticket.fields.internalNote}}' }] };
    expect(w.problem(await postRule(notice).expect(422))).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'actions', reason: 'UNKNOWN_FIELD' });
    await postRule({ ...notice, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Plataforma: {{ticket.fields.platform}}' }] }).expect(201);

    const ruleId = await createRule({
      name: 'Nota de campos',
      trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' },
      actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Plataforma {{ticket.fields.platform}}; nota [{{ticket.fields.internalNote}}]' } }],
    });
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
    await edit(ticketId, { platform: 'app' });
    await settle();
    const notes = ((await ticket(ticketId))['messages'] as Array<Record<string, unknown>>).filter((message) => message['visibility'] === 'INTERNAL');
    expect(notes.map((note) => [note['author'], note['body']])).toEqual([[{ type: 'AUTOMATION', id: ruleId }, 'Plataforma App móvil; nota []']]);
  });
});
