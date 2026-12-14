import { automationRuleCreatedSchema, automationRuleLabelListSchema, automationRuleListSchema, automationRuleSchema, automationStatusCheckSchema, automationVersionSchema, statusCatalogSchema, topicCreatedSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';
import { UNKNOWN } from './support/ticketing-world.js';

const SECRET_NOTE = 'Canary note: llamar a Jane al +56 9 8765 4321';

/** The automation rules of a product through the real app (ADR-0085 §7, §10): administered by its PRODUCT_ADMIN, ordered as a whole, audited by ids only. */
describe('automation rules through the app: /v1/products/:productId/automation-rules', () => {
  const world = configurationWorld();
  const { w } = world;
  let admin: Headers;
  let solved: string;
  let topic: string;

  beforeEach(async () => {
    await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_rule_tombstones'].map((name) => w.connection.collection(name).deleteMany({})));
    admin = await world.productAdminOf(w.productA);
    const catalog = statusCatalogSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/statuses`), admin).expect(200)).body);
    solved = catalog.statuses.find((status) => status.category === 'SOLVED')?.id as string;
    topic = topicCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${w.productA}/topics`), admin).send({ name: 'Acceso' }).expect(201)).body).id;
  });

  const base = `/v1/products/`;
  const rules = (productId = w.productA): string => `${base}${productId}/automation-rules`;
  const rule = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    name: 'Cerrar los resueltos',
    trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: solved } },
    conditions: { all: [{ field: 'TOPIC', operator: 'IS_NOT', value: topic }], any: [] },
    actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }, { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: SECRET_NOTE } }],
    stopProcessing: false,
    ...overrides,
  });
  const create = async (overrides: Record<string, unknown> = {}, who = admin): Promise<{ id: string; version: number }> =>
    automationRuleCreatedSchema.parse((await w.as(w.http.post(rules()), who).send(rule(overrides)).expect(201)).body);
  const list = async () => automationRuleListSchema.parse((await w.as(w.http.get(rules()), admin).expect(200)).body);

  it('creates, reads, edits, switches, reorders and deletes the rules of the product, auditing ids only', async () => {
    const first = await create({}, admin);
    expect(first.version).toBe(1);
    const second = await create({ name: 'Urgentes', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] });
    const created = automationRuleSchema.parse((await w.as(w.http.get(`${rules()}/${first.id}`), admin).expect(200)).body);
    expect(created).toMatchObject({ id: first.id, productId: w.productA, name: 'Cerrar los resueltos', enabled: false, position: 0, version: 1, trigger: rule().trigger, conditions: rule().conditions });

    const edited = automationVersionSchema.parse((await w.as(w.http.put(`${rules()}/${first.id}`), admin).send({ ...rule({ name: 'Cerrar a los 5 días' }), expectedVersion: 1 }).expect(200)).body);
    expect(edited.version).toBe(2);
    await w.as(w.http.post(`${rules()}/${first.id}/enable`), admin).expect(204);
    await w.as(w.http.post(`${rules()}/${first.id}/enable`), admin).expect(204);

    const before = await list();
    expect(before.items.map((item) => [item.id, item.position, item.enabled])).toEqual([[first.id, 0, true], [second.id, 1, false]]);
    const reordered = automationVersionSchema.parse((await w.as(w.http.post(`${rules()}/reorder`), admin).send({ ruleIds: [second.id.toUpperCase(), first.id.toUpperCase()], expectedVersion: before.version }).expect(200)).body);
    expect(reordered.version).toBe(before.version + 1);
    expect((await list()).items.map((item) => item.id)).toEqual([second.id, first.id]);

    await w.as(w.http.post(`${rules()}/${first.id}/disable`), admin).expect(204);
    await w.as(w.http.delete(`${rules()}/${second.id}`), admin).expect(204);
    expect((await list()).items.map((item) => [item.id, item.position, item.enabled])).toEqual([[first.id, 0, false]]);

    await w.dispatcher.drain();
    const types = (await w.audit.listByAggregate('AutomationRule', first.id)).map((entry) => entry.eventType);
    expect(types).toEqual(['automations.rule-created', 'automations.rule-updated', 'automations.rule-enabled', 'automations.rule-disabled']);
    const outbox = JSON.stringify(await w.connection.collection('outbox').find({ type: /^automations\./ }).toArray());
    for (const secret of ['Canary', 'Cerrar', 'Urgentes', '4321']) expect(outbox).not.toContain(secret);
  });

  // ADR-0085 §5: the history names a rule by its id; a deleted rule keeps its name for any agent of the product, and the live list no longer has it.
  it('keeps naming a deleted rule in the labels of its product, and only there', async () => {
    const kept = await create({ name: 'Sigue' });
    const gone = await create({ name: 'Borrada' });
    await w.as(w.http.delete(`${rules()}/${gone.id}`), admin).expect(204);
    const agent = w.agent(w.ada); // an AGENT of A, not its admin
    const labels = automationRuleLabelListSchema.parse((await w.as(w.http.get(`${rules()}/labels`), agent).expect(200)).body);
    expect(labels.items.map((item) => [item.id, item.name])).toEqual([[kept.id, 'Sigue'], [gone.id, 'Borrada']]);
    expect((await list()).items.map((item) => item.id)).toEqual([kept.id]);
    const otherAdmin = await world.productAdminOf(w.productB);
    const other = automationRuleLabelListSchema.parse((await w.as(w.http.get(`${rules(w.productB)}/labels`), otherAdmin).expect(200)).body);
    expect(other.items.map((item) => item.id)).not.toContain(gone.id);
  });

  it('refuses a stale edit and a stale reorder with 409, and a reorder that is not every rule once with 422', async () => {
    const { id } = await create();
    await w.as(w.http.put(`${rules()}/${id}`), admin).send({ ...rule({ name: 'Uno' }), expectedVersion: 1 }).expect(200);
    expect(w.problem(await w.as(w.http.put(`${rules()}/${id}`), admin).send({ ...rule({ name: 'Dos' }), expectedVersion: 1 }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    expect(w.problem(await w.as(w.http.post(`${rules()}/reorder`), admin).send({ ruleIds: [id], expectedVersion: 7 }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    const res = await w.as(w.http.post(`${rules()}/reorder`), admin).send({ ruleIds: [id, UNKNOWN], expectedVersion: 1 }).expect(422);
    expect(w.problem(res)).toMatchObject({ code: 'AUTOMATION_RULE_ORDER_MISMATCH', field: 'ruleIds' });
  });

  it.each<[string, () => Record<string, unknown>, string, Record<string, string>]>([
    ['a rule without actions', () => rule({ actions: [] }), 'INVALID_AUTOMATION_RULE', { field: 'actions', reason: 'REQUIRED' }],
    ['a customer notice with internal data', () => rule({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Lo revisa {{escalation.team}}' }] }), 'INVALID_AUTOMATION_RULE', { field: 'actions', reason: 'UNKNOWN_FIELD' }],
    ['a topic of no product', () => rule({ actions: [{ type: 'SET_TOPIC', topicId: UNKNOWN }] }), 'AUTOMATION_RULE_TOPIC_UNAVAILABLE', { field: 'actions' }],
    ['a status of no product', () => rule({ conditions: { all: [{ field: 'STATUS', operator: 'IS', value: UNKNOWN }], any: [] } }), 'AUTOMATION_RULE_STATUS_UNAVAILABLE', { field: 'conditions' }],
    ['an action on a status of no product', () => rule({ actions: [{ type: 'SET_STATUS', statusId: UNKNOWN }] }), 'AUTOMATION_RULE_STATUS_UNAVAILABLE', { field: 'actions' }],
    ['two actions on the status', () => rule({ actions: [{ type: 'SET_STATUS', statusId: solved }, { type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }] }), 'INVALID_AUTOMATION_RULE', { field: 'actions', reason: 'DUPLICATE' }],
    ['an assignee who is not an agent of the product', () => rule({ actions: [{ type: 'SET_ASSIGNEE', agentId: w.bob }] }), 'AUTOMATION_RULE_AGENT_UNAVAILABLE', { field: 'actions' }],
    ['a team the product does not have', () => rule({ conditions: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: UNKNOWN }], any: [] } }), 'AUTOMATION_RULE_TEAM_UNAVAILABLE', { field: 'conditions' }],
    ['a quick reply that is not the product\'s', () => rule({ actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: UNKNOWN } }] }), 'AUTOMATION_RULE_QUICK_REPLY_UNAVAILABLE', { field: 'actions' }],
    ['a status by name', () => rule({ conditions: { all: [{ field: 'STATUS', operator: 'IS', value: 'Resuelto' }], any: [] } }), 'VALIDATION_FAILED', {}],
  ])('refuses %s with a 422 that never repeats the value, writing nothing', async (_, body, code, members) => {
    const res = await w.as(w.http.post(rules()), admin).send(body()).expect(422);
    expect(w.problem(res)).toMatchObject({ code, ...members });
    expect(JSON.stringify(res.body)).not.toMatch(/escalation\.team|Resuelto|Canary/);
    expect(await w.count('automation_rules')).toBe(0);
  });

  // ADR-0144 §4: the case that started it. In the seeded flow, a ticket in «En revisión interna» reaches two open statuses, so only an exact one can be meant.
  it('says whether a status action works in the current flow and why not, for a rule it does not need saved, writing nothing', async () => {
    const { statuses } = statusCatalogSchema.parse((await w.as(w.http.get(`/v1/products/${w.productA}/statuses`), admin).expect(200)).body);
    const idOf = (name: string): string => statuses.find((status) => status.name === name)?.id as string;
    const check = async (from: string, action: Record<string, unknown>) =>
      automationStatusCheckSchema.parse(
        (await w.as(w.http.post(`${rules()}/status-check`), admin).send({ trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [{ field: 'STATUS', operator: 'IS', value: from }], any: [] }, action }).expect(200)).body,
      );
    const progress = idOf('En progreso');
    expect(await check(idOf('En revisión interna'), { type: 'SET_STATUS_CATEGORY', category: 'OPEN' })).toEqual({ works: false, reason: 'SEVERAL_TRANSITIONS' });
    expect(await check(idOf('En revisión interna'), { type: 'SET_STATUS', statusId: progress })).toEqual({ works: true, reason: null });
    expect(await check(idOf('Nuevo'), { type: 'SET_STATUS', statusId: progress })).toEqual({ works: true, reason: null });
    expect(await check(idOf('Nuevo'), { type: 'SET_STATUS', statusId: solved })).toEqual({ works: false, reason: 'NO_TRANSITION' });
    expect(await w.count('automation_rules')).toBe(0);

    const body = { trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [], any: [] }, action: { type: 'SET_STATUS', statusId: progress } };
    expect(w.problem(await w.as(w.http.post(`${rules()}/status-check`), admin).send({ ...body, action: { type: 'SET_PRIORITY', priority: 'HIGH' } }).expect(422)).code).toBe('VALIDATION_FAILED');
    for (const who of await world.notAdminsOfA()) expect(w.problem(await w.as(w.http.post(`${rules()}/status-check`), who).send(body).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await w.as(w.http.post(`${rules()}/status-check`), await w.customer()).send(body).expect(401);
  });

  it('is the PRODUCT_ADMIN\'s only: agents, supervisors and admins of another product get a 403; a rule of another product is a 404', async () => {
    const { id } = await create();
    for (const who of await world.notAdminsOfA()) {
      expect(w.problem(await w.as(w.http.get(rules()), who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await w.as(w.http.post(rules()), who).send(rule()).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
      expect(w.problem(await w.as(w.http.delete(`${rules()}/${id}`), who).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    }
    const adminOfB = await world.productAdminOf(w.productB);
    expect(w.problem(await w.as(w.http.get(`${rules(w.productB)}/${id}`), adminOfB).expect(404)).code).toBe('AUTOMATION_RULE_NOT_FOUND');
    expect(w.problem(await w.as(w.http.post(`${rules(w.productB)}/${id}/enable`), adminOfB).expect(404)).code).toBe('AUTOMATION_RULE_NOT_FOUND');
    expect(w.problem(await w.as(w.http.get(`${rules()}/not-an-id`), admin).expect(404)).code).toBe('AUTOMATION_RULE_NOT_FOUND');
    expect(await w.count('automation_rules')).toBe(1);
    await w.http.get(rules()).expect(401);
    await w.as(w.http.get(rules()), await w.customer()).expect(401);
  });
});
