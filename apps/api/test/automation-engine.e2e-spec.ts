import { automationRuleCreatedSchema, automationRuleListSchema, automationRuleRunListSchema, cannedResponseCreatedSchema, statusCatalogSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { CreateTeam } from '../src/products/application/create-team.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { expectOk } from './support/result.js';
import { adminOf } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_BODY = 'Canary body: my card 4242 was charged twice';

/** The rules by event through the real app (ADR-0085 §4): an event of a ticket runs the rules of its product, as their own actor, never in a chain. */
describe('automation rules by event through the app', () => {
  const world = configurationWorld();
  const { w } = world;
  let admin: Headers;

  beforeEach(async () => {
    await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_rule_runs', 'automation_ticket_tallies'].map((name) => w.connection.collection(name).deleteMany({})));
    admin = await world.productAdminOf(w.productA);
  });

  const rules = `/v1/products/`;
  const createRule = async (body: Record<string, unknown>, productId = w.productA, who = admin): Promise<string> => {
    const { id } = automationRuleCreatedSchema.parse((await w.as(w.http.post(`${rules}${productId}/automation-rules`), who).send({ conditions: { all: [], any: [] }, stopProcessing: false, ...body }).expect(201)).body);
    await w.as(w.http.post(`${rules}${productId}/automation-rules/${id}/enable`), who).expect(204);
    return id;
  };
  const openTicket = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const ticket = async (ticketId: string) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
  const history = async (ticketId: string) => ((await w.as(w.http.get(`/v1/tickets/${ticketId}/activity`), w.agent(w.ada)).expect(200)).body as { items: Array<Record<string, unknown>> }).items;
  const runsOf = (ruleId: string) => w.connection.collection('automation_rule_runs').find({ ruleId: toBinary(ruleId) }).toArray();

  it('changes a new ticket as the rule, which the ticket history shows as the automation', async () => {
    const ruleId = await createRule({ name: 'Urgentes', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] });
    const ticketId = await openTicket();
    await settle();

    expect(await ticket(ticketId)).toMatchObject({ priority: 'URGENT' });
    expect((await history(ticketId)).find((line) => line['type'] === 'PRIORITY_CHANGED')).toMatchObject({ from: 'NORMAL', to: 'URGENT', actor: { type: 'AUTOMATION', id: ruleId } });
    const page = automationRuleRunListSchema.parse((await w.as(w.http.get(`${rules}${w.productA}/automation-rules/${ruleId}/runs`), admin).expect(200)).body);
    expect(page).toEqual({ items: [{ id: expect.any(String), ticketId, ticket: { number: expect.stringMatching(/^[A-Z]{2,5}-[0-9]+$/), subject: null }, event: 'TICKET_CREATED', ranAt: expect.any(String), actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'URGENT' } }] }], nextCursor: null });
    const list = automationRuleListSchema.parse((await w.as(w.http.get(`${rules}${w.productA}/automation-rules`), admin).expect(200)).body);
    expect(list.items.find((rule) => rule.id === ruleId)?.lastRanAt).toBe(page.items[0]?.ranAt); // ADR-0148 §3
    expect(w.problem(await w.as(w.http.get(`${rules}${w.productA}/automation-rules/${ruleId}/runs`), w.agent(w.ada)).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(w.problem(await w.as(w.http.get(`${rules}${w.productA}/automation-rules/${ruleId}/runs?cursor=!!`), admin).expect(422))).toMatchObject({ code: 'INVALID_LIST_QUERY', field: 'cursor' });
    expect(JSON.stringify(await w.connection.collection('automation_rule_runs').find().toArray())).not.toMatch(/Canary|Urgentes/);
  });

  it('moves a new ticket to the exact status of the rule (ADR-0144)', async () => {
    const { statuses } = statusCatalogSchema.parse((await w.as(w.http.get(`${rules}${w.productA}/statuses`), admin).expect(200)).body);
    const progress = statuses.find((status) => status.name === 'En progreso')?.id as string;
    const ruleId = await createRule({ name: 'En progreso', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'SET_STATUS', statusId: progress }] });
    const ticketId = await openTicket();
    await settle();
    expect((await w.stored(ticketId))?.['statusId']).toEqual(toBinary(progress));
    expect((await runsOf(ruleId))[0]?.['actions']).toEqual([{ type: 'SET_STATUS', outcome: 'DONE', change: { from: statuses.find((status) => status.name === 'Nuevo')?.id, to: progress } }]);
  });

  it('never runs a rule on what another rule did, nor on its consequences, but does on the same change made by a person (no chaining, §4)', async () => {
    await createRule({ name: 'Alta', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const chained = await createRule({ name: 'Asignar', trigger: { type: 'EVENT', event: 'PRIORITY_CHANGED' }, actions: [{ type: 'SET_ASSIGNEE', agentId: w.ada }] });
    const ticketId = await openTicket();
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ priority: 'HIGH', assigneeId: null });
    expect(await runsOf(chained)).toEqual([]);

    await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.ada)).send({ priority: 'URGENT' }).expect(204);
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ assigneeId: w.ada });
    expect(await runsOf(chained)).toHaveLength(1);
  });

  it('logs what an action cannot do and goes on; at the limit of the ticket it changes nothing more and flags it', async () => {
    const ruleId = await createRule({
      name: 'Tope',
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }, { type: 'SET_ASSIGNEE', agentId: w.ada }, { type: 'SET_PRIORITY', priority: 'LOW' }],
    });
    const ticketId = await openTicket();
    await w.connection.collection('automation_ticket_tallies').insertOne({ _id: toBinary(ticketId), tenantId: toBinary((await w.stored(ticketId))?.['tenantId'] as never), productId: toBinary(w.productA), changes: 99, updatedAt: new Date() } as never);
    await settle();

    const [run] = await runsOf(ruleId);
    expect(run?.['actions']).toEqual([
      { type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'NO_TRANSITION_TO_CATEGORY' },
      { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: null, to: w.ada } },
      { type: 'SET_PRIORITY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' },
    ]);
    expect(await ticket(ticketId)).toMatchObject({ assigneeId: w.ada, priority: 'NORMAL' });
    expect(await w.count('outbox', { type: 'automations.ticket-limit-reached', 'payload.ticketId': ticketId })).toBe(1);
    expect(await ticket(ticketId)).toMatchObject({ reviewAutomationRules: true });
  });

  it('runs the rules of «una derivación se creó» once per escalation window of the ticket', async () => {
    const ruleId = await createRule({ name: 'Derivados', trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const ticketId = await openTicket();
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    const escalate = () => w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    await escalate();
    await escalate(); // joins the open window
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ priority: 'HIGH' });
    expect(await runsOf(ruleId)).toHaveLength(1);
  });

  // ADR-0149: «derivado a TI → …», on every escalation of the ticket to that team, unlike «una derivación se creó».
  it('runs the rules of «se deriva a un equipo» each time the ticket reaches the team the rule names, and never for another team', async () => {
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    const toTeam = { type: 'EVENT', event: 'ESCALATED_TO_TEAM' };
    const ruleId = await createRule({ name: 'Derivados a TI', trigger: toTeam, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: team }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const otherId = await createRule({ name: 'Derivados a otro equipo', trigger: toTeam, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: team }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] });
    const ticketId = await openTicket();
    const escalate = () => w.as(w.http.post(`/v1/tickets/${ticketId}/escalations`), w.agent(w.ada)).send({ teamId: team, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    await escalate();
    await escalate(); // a second escalation while the first is open: «una derivación se creó» would not run again
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ priority: 'HIGH' });
    expect(await runsOf(ruleId)).toHaveLength(2);
    expect(await runsOf(otherId)).toHaveLength(0);
  });

  // ADR-0149, review R3-001: a redirect names every ticket linked to the escalation in ONE event; each ticket gets its own note of the rule.
  it('leaves the note of «se deriva a un equipo» on every ticket of an escalation redirected to the team', async () => {
    const technology = expectOk(await w.app.get(CreateTeam).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Tecnología', level: 3 })).teamId;
    const toTeam = { type: 'EVENT', event: 'ESCALATED_TO_TEAM' };
    await createRule({ name: 'A Tecnología', trigger: toTeam, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: technology }], any: [] }, actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Llegó a Tecnología' } }] });
    const [origin, linked] = [await openTicket(), await openTicket()];
    const specialists = (await w.teamIdsOf(w.grace))[0] as string;
    const escalated = await w.as(w.http.post(`/v1/tickets/${origin}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Duplicated charge', summary: 'Canary summary' }).expect(201);
    const { escalationId } = escalated.body as { escalationId: string };
    await w.as(w.http.post(`/v1/escalations/${escalationId}/tickets`), w.agent(w.ada)).send({ ticketId: linked }).expect(200);
    await w.as(w.http.post(`/v1/escalations/${escalationId}/redirect`), w.agent(w.grace)).send({ teamId: technology, reason: 'Canary reason: it is a technology case' }).expect(200);
    await settle();
    for (const ticketId of [origin, linked]) {
      const notes = ((await ticket(ticketId))['messages'] as Array<Record<string, unknown>>).filter((message) => message['visibility'] === 'INTERNAL' && message['body'] === 'Llegó a Tecnología');
      expect(notes).toHaveLength(1);
    }
  });

  it('refuses a customer notice and a condition on the team of an escalation where they cannot apply (ADR-0149 §2, §3)', async () => {
    const team = (await w.teamIdsOf(w.grace))[0] as string;
    const create = (body: Record<string, unknown>) => w.as(w.http.post(`${rules}${w.productA}/automation-rules`), admin).send({ name: 'x', conditions: { all: [], any: [] }, stopProcessing: false, ...body });
    const notice = await create({ trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }] }).expect(422);
    expect(w.problem(notice)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'actions', reason: 'INVALID' });
    const condition = await create({ trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: team }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] }).expect(422);
    expect(w.problem(condition)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'conditions', reason: 'INVALID' });
  });

  // ADR-0151: «se abre una solicitud interna», on the ORIGIN ticket and in its product, only for the product the request went to.
  it('runs the rules of «se abre una solicitud interna» on the ticket a request goes out from, only for the product the rule names (ADR-0151 §1, §2)', async () => {
    await w.connection.collection('products').updateOne({ _id: toBinary(w.productB) }, { $set: { receivesInternalRequests: true } });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada.lovelace@org.example.com' } });
    const requested = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };
    const toBId = await createRule({ name: 'Pedidos a B', trigger: requested, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: w.productB }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const notBId = await createRule({ name: 'Pedidos a otro producto', trigger: requested, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: w.productB }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] });
    const origin = await openTicket();
    const res = await w.as(w.http.post(`/v1/tickets/${origin}/internal-requests`), w.agent(w.ada)).send({ targetProductId: w.productB, subject: 'VPN down', description: 'The VPN of the billing office is down' }).expect(201);
    expect((res.body as { id: string }).id).not.toBe(origin);
    await settle();
    expect(await ticket(origin)).toMatchObject({ priority: 'HIGH' }); // the rule acts on the origin ticket, not on the new one in the other product
    expect(await runsOf(toBId)).toHaveLength(1);
    expect(await runsOf(toBId)).toEqual([expect.objectContaining({ ticketId: toBinary(origin), event: 'INTERNAL_REQUEST_OPENED' })]);
    expect(await runsOf(notBId)).toHaveLength(0);
  });

  it('refuses a customer notice, and a condition on the product of a request, where they cannot apply (ADR-0151 §2, §3)', async () => {
    const create = (body: Record<string, unknown>) => w.as(w.http.post(`${rules}${w.productA}/automation-rules`), admin).send({ name: 'x', conditions: { all: [], any: [] }, stopProcessing: false, ...body });
    const requested = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };
    const requestTo = (value: string, trigger: Record<string, unknown> = requested) => create({ trigger, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    const notice = await create({ trigger: requested, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }] }).expect(422);
    expect(w.problem(notice)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'actions', reason: 'INVALID' });
    const otherTrigger = await requestTo(w.productB, { type: 'EVENT', event: 'ESCALATION_CREATED' }).expect(422);
    expect(w.problem(otherTrigger)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'conditions', reason: 'INVALID' });
    const unknown = await requestTo('00000000-0000-7000-8000-0000000000ff').expect(422);
    expect(w.problem(unknown)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'conditions', reason: 'INVALID' });
    const own = await requestTo(w.productA).expect(422);
    expect(w.problem(own)).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'conditions', reason: 'INVALID' });
    await requestTo(w.productB).expect(201);
  });

  it('leaves internal notes authored by the rule: its own text, and a PRODUCT quick reply filled for the ticket', async () => {
    const quickReplyId = cannedResponseCreatedSchema.parse(
      (await w.as(w.http.post('/v1/canned-responses'), admin).send({ productId: w.productA, scope: 'PRODUCT', usage: 'ANY', title: 'Aviso interno', text: 'Caso {{ticket.number}} de {{product.name}}, por {{agent.displayName}}' }).expect(201)).body,
    ).id;
    const ruleId = await createRule({
      name: 'Notas nuevas',
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar la factura' } }, { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId } }],
    });
    const ticketId = await openTicket();
    await settle();
    const view = await ticket(ticketId);
    const notes = (view['messages'] as Array<Record<string, unknown>>).filter((message) => message['visibility'] === 'INTERNAL');
    expect(notes.map((note) => [note['author'], note['body']])).toEqual([
      [{ type: 'AUTOMATION', id: ruleId }, 'Revisar la factura'],
      [{ type: 'AUTOMATION', id: ruleId }, `Caso ${view['number'] as string} de Product AAA, por Notas nuevas`],
    ]);
    expect((await w.as(w.http.get(`/v1/tickets/${ticketId}`), await w.customer()).expect(200)).body).not.toMatchObject({ messages: expect.arrayContaining([expect.objectContaining({ body: 'Revisar la factura' })]) });
  });

  it('tells the agents of the ticket\'s owner team in their bell, with the rule\'s name and text', async () => {
    const ruleId = await createRule({ name: 'Avisar al equipo', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Ticket nuevo de facturación' }] });
    const ticketId = await openTicket();
    await settle();
    const bell = (await w.as(w.http.get('/v1/me/notifications'), w.agent(w.ada)).expect(200)).body as { items: Array<Record<string, unknown>> };
    expect(bell.items.filter((item) => item['kind'] === 'AUTOMATION_NOTICE')).toEqual([
      expect.objectContaining({ ticketId, automation: { ruleId, ruleName: 'Avisar al equipo', text: 'Ticket nuevo de facturación' } }),
    ]);
    expect(JSON.stringify(bell)).not.toMatch(/Canary|4242/);
  });

  it('runs only the rules of the ticket\'s own product', async () => {
    const adminOfB = await world.productAdminOf(w.productB);
    const ofB = await createRule({ name: 'De B', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }, w.productB, adminOfB);
    const ticketId = await openTicket();
    await settle();
    expect(await ticket(ticketId)).toMatchObject({ priority: 'NORMAL' });
    expect(await runsOf(ofB)).toEqual([]);
  });
});
