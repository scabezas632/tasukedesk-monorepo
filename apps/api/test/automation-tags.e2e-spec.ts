import { agentTicketViewSchema, automationRuleCreatedSchema, automationRuleRunListSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const HOUR_MS = 3_600_000;

/**
 * The tags in the automation rules through the real app (ADR-0091 §5, ADR-0085 §2-§4): conditions on the tags of the ticket and of its company, actions that add
 * and remove a ticket tag with the rule's actor, an archived tag logged as not applicable, no chaining, and tag changes that re-arm the rules by time.
 */
describe('automation rules with tags through the app', () => {
  const world = configurationWorld({ scheduler: { enabled: false } });
  const { w } = world;
  let admin: Headers;
  let runner: ScheduledTaskRunner;

  beforeAll(() => {
    runner = w.app.get<ScheduledTaskRunner>(SCHEDULED_TASK_RUNNER);
  });

  beforeEach(async () => {
    await Promise.all(['automation_rules', 'automation_rule_orders', 'automation_rule_runs', 'automation_ticket_tallies', 'automation_time_rule_applications', 'scheduled_tasks'].map((name) => w.connection.collection(name).deleteMany({})));
    admin = await world.productAdminOf(w.productA);
  });

  const rules = (): string => `/v1/products/${w.productA}/automation-rules`;
  const createRule = async (body: Record<string, unknown>): Promise<string> => {
    const { id } = automationRuleCreatedSchema.parse((await w.as(w.http.post(rules()), admin).send({ conditions: { all: [], any: [] }, stopProcessing: false, enabled: true, ...body }).expect(201)).body);
    return id;
  };
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  const tag = async (name: string): Promise<string> => ((await w.as(w.http.post(`/v1/products/${w.productA}/tags`), admin).send({ name }).expect(201)).body as { id: string }).id;
  const archive = (tagId: string) => w.as(w.http.post(`/v1/tags/${tagId}/archive`), admin).expect(204);
  const company = async (name: string): Promise<string> => ((await w.as(w.http.post('/v1/companies'), world.owner).send({ name }).expect(201)).body as { id: string }).id;
  const setCompanyTags = (companyId: string, tagIds: readonly string[]) => w.as(w.http.put(`/v1/products/${w.productA}/company-tags/${companyId}`), admin).send({ tagIds }).expect(200);
  /** A ticket of Jane (of Acme once linked), or of Ann, a customer of no company. */
  const open = async (who: 'jane' | 'ann' = 'jane'): Promise<string> => {
    const customer = who === 'jane' ? await w.customer({ sub: 'jane-1' }) : await w.customer({ sub: 'ann-1', email: 'ann@example.com', name: 'Ann' });
    const res = await w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY }).expect(201);
    w.clock.advance({ minutes: 1 });
    return (res.body as { id: string }).id;
  };
  /** Jane's contact is linked to the company, so every ticket she opens from now on belongs to it. */
  const janeWorksAt = async (companyId: string): Promise<void> => {
    const first = await open();
    await w.as(w.http.put(`/v1/tickets/${first}/customer-company`), admin).send({ companyId }).expect(204);
    await settle();
  };
  const tagsOf = async (ticketId: string): Promise<readonly string[]> => agentTicketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body).tagIds;
  const runsOf = async (ruleId: string) => automationRuleRunListSchema.parse((await w.as(w.http.get(`${rules()}/${ruleId}/runs`), admin).expect(200)).body).items;
  const tagEvents = async (ticketId: string) => w.connection.collection('outbox').find({ type: 'ticketing.ticket-tags-changed', aggregateId: toBinary(ticketId) }).toArray();

  // ADR-0091 §5, its example: «Ticket creado · la empresa tiene "riesgo de churn" → prioridad alta y etiqueta "seguimiento comercial"».
  it('tags a new ticket of a company that has a tag, with the rule\'s actor, and leaves a ticket of a company without it', async () => {
    const [churn, followUp] = [await tag('Riesgo de churn'), await tag('Seguimiento comercial')];
    const ruleId = await createRule({
      name: 'Churn al comercial',
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: churn }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'ADD_TICKET_TAG', tagId: followUp }],
    });
    const acme = await company('Acme');
    await janeWorksAt(acme);
    await setCompanyTags(acme, [churn]);
    const tagged = await open();
    const untagged = await open('ann');
    await settle();

    expect(await tagsOf(tagged)).toEqual([followUp]);
    expect(await tagsOf(untagged)).toEqual([]);
    expect((await runsOf(ruleId)).map((run) => [run.ticketId, run.actions])).toEqual([[tagged, [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }, { type: 'ADD_TICKET_TAG', outcome: 'DONE' }]]]);
    const [event] = await tagEvents(tagged);
    expect([event?.['actor'], event?.['payload']]).toEqual([{ type: 'AUTOMATION', id: ruleId }, { ticketId: tagged, productId: w.productA, added: [followUp], removed: [] }]);
  });

  it('removes a ticket tag, and runs a rule on the tag the ticket has or has not', async () => {
    const [vip, legacy] = [await tag('VIP'), await tag('Legado')];
    const ruleId = await createRule({
      name: 'Sin legado',
      trigger: { type: 'EVENT', event: 'PRIORITY_CHANGED' },
      conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS_NOT', value: vip }], any: [] },
      actions: [{ type: 'REMOVE_TICKET_TAG', tagId: legacy }],
    });
    const [plain, important] = [await open(), await open()];
    for (const ticketId of [plain, important]) await w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), w.agent(w.ada)).send({ add: ticketId === important ? [legacy, vip] : [legacy], remove: [] }).expect(200);
    for (const ticketId of [plain, important]) await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.ada)).send({ priority: 'HIGH' }).expect(204);
    await settle();

    expect(await tagsOf(plain)).toEqual([]);
    expect(await tagsOf(important)).toEqual([legacy, vip]);
    expect((await runsOf(ruleId)).map((run) => run.ticketId)).toEqual([plain]);
  });

  // ADR-0091 §5: «una etiqueta archivada después hace que la acción no se pueda aplicar y se registre en el historial de la regla».
  it('logs a tag archived after the rule was written as not applicable, goes on with the other actions, and refuses a rule naming it from then on', async () => {
    const stale = await tag('Campaña 2025');
    const ruleId = await createRule({ name: 'Campaña', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'ADD_TICKET_TAG', tagId: stale }, { type: 'SET_PRIORITY', priority: 'HIGH' }] });
    await archive(stale);
    const ticketId = await open();
    await settle();

    expect(await tagsOf(ticketId)).toEqual([]);
    expect((await runsOf(ruleId))[0]?.actions).toEqual([{ type: 'ADD_TICKET_TAG', outcome: 'REFUSED', code: 'TAG_NOT_AVAILABLE' }, { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }]);
    const refused = w.problem(await w.as(w.http.post(rules()), admin).send({ name: 'Otra', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'REMOVE_TICKET_TAG', tagId: stale }], stopProcessing: false }).expect(422));
    expect(refused).toMatchObject({ code: 'AUTOMATION_RULE_TAG_UNAVAILABLE', field: 'actions' });
    // a condition may still name it: a ticket or a company may keep an archived tag
    await createRule({ name: 'Con la campaña', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: stale }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] });
  });

  // ADR-0091 §5, ADR-0085 §4: «una etiqueta que agrega una regla no dispara otras reglas».
  it('never runs a rule again on the tag a rule added: no chaining', async () => {
    const followUp = await tag('Seguimiento');
    const listening = await createRule({ name: 'Con seguimiento', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: followUp }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] });
    const tagging = await createRule({ name: 'Etiquetar', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [{ type: 'ADD_TICKET_TAG', tagId: followUp }] });
    const ticketId = await open();
    await settle();

    expect(await tagsOf(ticketId)).toEqual([followUp]);
    expect(await runsOf(tagging)).toHaveLength(1);
    expect(await runsOf(listening)).toEqual([]); // it came first in the list and the tag change starts no pass of its own
    expect(((await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as { priority: string }).priority).toBe('NORMAL');
  });

  describe('a change of tags re-arms the rules by time (ADR-0091 §5, ADR-0085 §4 «sin repetirse»)', () => {
    const check = async (): Promise<void> => {
      await w.connection.collection('scheduled_tasks').updateMany({ type: 'automations.run-time-rules', status: 'PENDING' }, { $set: { runAt: w.clock.now() } });
      await runner.runDue();
      await settle();
    };
    const inStatusFor = async (ticketId: string, hours: number): Promise<void> => {
      await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusChangedAt: new Date(w.clock.now().getTime() - hours * HOUR_MS) } });
    };
    const applied = async (ruleId: string): Promise<string[]> =>
      (await w.connection.collection('automation_time_rule_applications').find({ ruleId: toBinary(ruleId) }).toArray()).map((doc) => fromBinary(doc['ticketId'] as Parameters<typeof fromBinary>[0]));

    it('forgets a rule on a ticket tag when an agent removes the tag', async () => {
      const vip = await tag('VIP');
      const ruleId = await createRule({ name: 'VIP viejos', trigger: { type: 'TIME', after: { amount: 2, unit: 'HOURS' }, status: null }, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: vip }], any: [] }, actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar' } }] });
      const ticketId = await open();
      await w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), w.agent(w.ada)).send({ add: [vip], remove: [] }).expect(200);
      await settle();
      await inStatusFor(ticketId, 3);
      await check();
      expect(await applied(ruleId)).toEqual([ticketId]);

      await w.as(w.http.post(`/v1/tickets/${ticketId}/tags`), w.agent(w.ada)).send({ add: [], remove: [vip] }).expect(200);
      await settle();
      expect(await applied(ruleId)).toEqual([]);
    });

    it('forgets a rule on a company tag for the tickets of the company when the company loses the tag', async () => {
      const churn = await tag('Churn');
      const ruleId = await createRule({ name: 'Churn viejos', trigger: { type: 'TIME', after: { amount: 2, unit: 'HOURS' }, status: null }, conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: churn }], any: [] }, actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Llamar' } }] });
      const acme = await company('Acme');
      await janeWorksAt(acme);
      await setCompanyTags(acme, [churn]);
      const ticketId = await open();
      await settle();
      await inStatusFor(ticketId, 3);
      await check();
      expect(await applied(ruleId)).toContain(ticketId);

      await setCompanyTags(acme, []);
      await settle();
      expect(await applied(ruleId)).toEqual([]);
    });
  });
});
