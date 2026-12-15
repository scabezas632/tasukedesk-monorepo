import { automationRuleTrialSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_BODY = 'Canary body: my card 4242 was charged twice';

/** «Probar con un ticket» through the real app (ADR-0148 §4-§5): it answers what the rule would do, and no collection of the database changes. */
describe('the trial of an automation rule through the app', () => {
  const world = configurationWorld();
  const { w } = world;
  let admin: Headers;
  let ticketNumber: string;

  beforeEach(async () => {
    admin = await world.productAdminOf(w.productA);
    const { id } = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string };
    ticketNumber = ((await w.as(w.http.get(`/v1/tickets/${id}`), w.agent(w.ada)).expect(200)).body as { number: string }).number;
    while ((await w.dispatcher.drain()) > 0);
  });

  const everything = async (): Promise<Record<string, unknown[]>> => {
    const db = w.connection.db;
    if (db === undefined) throw new Error('not connected');
    const names = (await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray()).map(({ name }) => name).filter((name) => !name.startsWith('system.')).sort();
    return Object.fromEntries(await Promise.all(names.map(async (name) => [name, await db.collection(name).find().sort({ _id: 1 }).toArray()] as const)));
  };
  const rule = {
    trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
    conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] },
    actions: [
      { type: 'SET_PRIORITY', priority: 'URGENT' },
      { type: 'SET_STATUS_CATEGORY', category: 'OPEN' },
      { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Mirar hoy' } },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Nuevo urgente' },
      { type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' },
    ],
  };
  const trial = (body: object, who = admin, productId = w.productA) => w.as(w.http.post(`/v1/products/${productId}/automation-rules/trial`), who).send(body);

  it('answers what every action would do, and writes nothing anywhere', async () => {
    const before = await everything();
    const result = automationRuleTrialSchema.parse((await trial({ ticketNumber: ticketNumber.toLowerCase(), rule }).expect(200)).body);
    expect(result).toMatchObject({ ticket: { number: ticketNumber }, applies: true, time: null, conditions: { all: [{ holds: true, actual: 'NORMAL' }], any: [] } });
    expect(result.actions).toMatchObject([
      { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'URGENT' } },
      { type: 'SET_STATUS_CATEGORY', outcome: 'DONE' },
      { type: 'ADD_INTERNAL_NOTE', outcome: 'DONE' },
      { type: 'NOTIFY_AGENTS', outcome: 'DONE' },
      { type: 'SEND_CUSTOMER_NOTICE', outcome: 'REFUSED', code: 'NOT_EMAIL' }, // the ticket came through the widget
    ]);
    expect(JSON.stringify(result)).not.toMatch(/Canary/);
    expect(await everything()).toEqual(before);
  });

  // ADR-0149 §4: a rule by «se deriva a un equipo» is tried as if the ticket had just reached the team named.
  it('tries the team of an escalation on the team the request names', async () => {
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    const toTeam = { trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: team }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] };
    expect((await trial({ ticketNumber, rule: toTeam, escalationTeamId: team }).expect(200)).body).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: team }] } });
    expect((await trial({ ticketNumber, rule: toTeam }).expect(200)).body).toMatchObject({ applies: false, conditions: { all: [{ holds: false }] } });
  });

  // ADR-0151 §4: a rule by «se abre una solicitud interna» is tried as if the ticket had just opened a request to the product named.
  it('tries the product of an internal request on the product the request names', async () => {
    const toProduct = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: w.productB }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] };
    expect((await trial({ ticketNumber, rule: toProduct, internalRequestProductId: w.productB }).expect(200)).body).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: w.productB }] } });
    expect((await trial({ ticketNumber, rule: toProduct }).expect(200)).body).toMatchObject({ applies: false, conditions: { all: [{ holds: false }] } });
    const notice = { trigger: toProduct.trigger, conditions: { all: [], any: [] }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' }] };
    expect(w.problem(await trial({ ticketNumber, rule: notice, internalRequestProductId: w.productB }).expect(422))).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'actions' });
  });

  it('says which condition fails, for a rule with no name yet', async () => {
    const failing = { ...rule, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] } };
    expect((await trial({ ticketNumber, rule: failing }).expect(200)).body).toMatchObject({ applies: false, conditions: { all: [{ holds: false, actual: 'NORMAL' }] }, actions: [] });
  });

  it('is the PRODUCT_ADMIN\'s, for a ticket of the product and a rule that could be saved', async () => {
    expect(w.problem(await trial({ ticketNumber, rule }, w.agent(w.ada)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    const adminOfB = (await world.agentWith(w.productB, 'PRODUCT_ADMIN', 'Admin of B')).headers;
    expect(w.problem(await trial({ ticketNumber, rule }, adminOfB, w.productB).expect(404))).toMatchObject({ code: 'AUTOMATION_TRIAL_TICKET_NOT_FOUND', field: 'ticketNumber' });
    expect(w.problem(await trial({ ticketNumber, rule: { ...rule, actions: [] } }).expect(422)).code).toBe('INVALID_AUTOMATION_RULE');
  });
});
