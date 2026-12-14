import { automationRuleCreatedSchema, automationRuleListSchema, automationRuleRunListSchema } from '@tasuke/contracts';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ScheduledTaskRunner } from '../src/shared/infrastructure/scheduling/scheduled-task-runner.js';
import { SCHEDULED_TASK_RUNNER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../src/shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../src/shared/kernel/escalation-notice-template.js';
import { DEFAULT_MOVE_NOTICE_TEMPLATES, DEFAULT_SPLIT_NOTICE_TEMPLATES } from '../src/automations/domain/automation-notice-rules.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const HOUR_MS = 3_600_000;

/** The rules by time through the real app (ADR-0085 §1, §4): the hourly check of a product, scheduled by its rules, applies them as their own actor. */
describe('automation rules by time through the app: automations.run-time-rules', () => {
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

  const rules = (productId = w.productA) => `/v1/products/${productId}/automation-rules`;
  const createRule = async (body: Record<string, unknown>): Promise<string> => {
    const { id } = automationRuleCreatedSchema.parse((await w.as(w.http.post(rules()), admin).send({ conditions: { all: [], any: [] }, stopProcessing: false, enabled: true, ...body }).expect(201)).body);
    return id;
  };
  const settle = async (): Promise<void> => {
    while ((await w.dispatcher.drain()) > 0);
  };
  /** A new ticket of product A that entered its status `hours` ago (moved in the store: an agent's token would not outlive a jump of the clock). */
  const ticketInStatusFor = async (hours: number): Promise<string> => {
    const ticketId = ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: 'My invoice is wrong' }).expect(201)).body as { id: string }).id;
    await settle();
    await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusChangedAt: new Date(w.clock.now().getTime() - hours * HOUR_MS) } });
    return ticketId;
  };
  const ticket = async (ticketId: string) => (await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200)).body as Record<string, unknown>;
  const timeTasks = async (): Promise<Array<Record<string, unknown>>> => w.connection.collection('scheduled_tasks').find({ type: 'automations.run-time-rules' }).toArray();

  it('applies an enabled rule by time on the check its creation scheduled, logs a run of no event, and checks again in an hour', async () => {
    const chained = await createRule({ name: 'Encadenada', trigger: { type: 'EVENT', event: 'PRIORITY_CHANGED' }, actions: [{ type: 'SET_ASSIGNEE', agentId: w.ada }] });
    const ruleId = await createRule({ name: 'Viejos urgentes', trigger: { type: 'TIME', after: { amount: 2, unit: 'HOURS' }, status: null }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] });
    const old = await ticketInStatusFor(3);
    const recent = await ticketInStatusFor(1);
    await settle(); // the rules' events schedule the check of the product, due now

    expect(await runner.runDue()).toBeGreaterThan(0);
    await settle();

    expect(await ticket(old)).toMatchObject({ priority: 'URGENT', assigneeId: null }); // no rule by event runs on what a rule did (§4)
    expect(await ticket(recent)).toMatchObject({ priority: 'NORMAL' });
    const page = automationRuleRunListSchema.parse((await w.as(w.http.get(`${rules()}/${ruleId}/runs`), admin).expect(200)).body);
    expect(page.items).toEqual([{ id: expect.any(String), ticketId: old, ticket: { number: expect.stringMatching(/^[A-Z]{2,5}-[0-9]+$/), subject: null }, event: null, ranAt: expect.any(String), actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'URGENT' } }] }]);
    expect(await w.count('automation_rule_runs', { ruleId: toBinary(chained) })).toBe(0);
    const tasks = await timeTasks();
    expect(tasks.map((task) => [task['status'], task['payload'], (task['runAt'] as Date).getTime() - w.clock.now().getTime()])).toEqual([['PENDING', { productId: w.productA }, HOUR_MS]]);
  });

  it('applies a rule by time once per stay of the ticket, and again after a change made its condition stop holding and hold again (§4)', async () => {
    const ruleId = await createRule({
      name: 'Altas viejas',
      trigger: { type: 'TIME', after: { amount: 2, unit: 'HOURS' }, status: null },
      conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] },
      actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar' } }],
    });
    const ticketId = await ticketInStatusFor(3);
    const setPriority = async (priority: string) => {
      await w.as(w.http.put(`/v1/tickets/${ticketId}/priority`), w.agent(w.ada)).send({ priority }).expect(204);
      await settle(); // the change re-arms the rules by time of the ticket
    };
    const check = async () => {
      await w.connection.collection('scheduled_tasks').updateMany({ type: 'automations.run-time-rules', status: 'PENDING' }, { $set: { runAt: w.clock.now() } }); // the next hour
      await runner.runDue();
      await settle();
    };
    await setPriority('HIGH');

    await check();
    await check(); // the condition still holds: it is not applied again, and the author need not negate it
    expect(await w.count('automation_rule_runs', { ruleId: toBinary(ruleId) })).toBe(1);
    expect(await w.count('automation_time_rule_applications', { ruleId: toBinary(ruleId) })).toBe(1);

    await setPriority('NORMAL'); // stops holding: forgotten at the change, not at the check
    expect(await w.count('automation_time_rule_applications', { ruleId: toBinary(ruleId) })).toBe(0);
    await setPriority('HIGH');
    await check();
    expect(await w.count('automation_rule_runs', { ruleId: toBinary(ruleId) })).toBe(2);
  });

  it('gives a new product the disabled auto-close example (§8) after its pre-created notice rules (§9), once, which schedules no check while it is off', async () => {
    const { id: productId } = (await w.as(w.http.post('/v1/products'), world.owner).send({ name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }).expect(201)).body as { id: string };
    await settle();
    await w.dispatcher.drain(); // nothing more to do: handled once

    const list = automationRuleListSchema.parse((await w.as(w.http.get(rules(productId)), await world.productAdminOf(productId)).expect(200)).body);
    expect(list.items).toEqual([
      // ADR-0085 §9: a new product has neither notice configured (both off by default): disabled, with the suggested texts in its customer's language.
      expect.objectContaining({
        name: 'Acuse de recibo',
        enabled: false,
        position: 0,
        trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
        conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES.es }],
      }),
      expect.objectContaining({
        name: 'Aviso al derivar',
        enabled: false,
        position: 1,
        trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es }],
      }),
      // ADR-0095 sections 6 and 10: the notices of a move and of a split into another product, ON, after the escalation notice.
      expect.objectContaining({
        name: 'Aviso al mover',
        enabled: true,
        position: 2,
        trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_MOVE' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_MOVE_NOTICE_TEMPLATES.es }],
      }),
      expect.objectContaining({
        name: 'Aviso al dividir',
        enabled: true,
        position: 3,
        trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_SPLIT_NOTICE_TEMPLATES.es }],
      }),
      expect.objectContaining({
        name: 'Cerrar los resueltos tras 4 días',
        enabled: false,
        position: 4,
        trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
        stopProcessing: false,
      }),
    ]);
    expect(await w.count('automation_example_seeds', { _id: toBinary(productId) })).toBe(1);
    expect(await w.count('automation_notice_rule_seeds', { _id: toBinary(productId) })).toBe(1);
    expect(await w.count('scheduled_tasks', { type: 'automations.run-time-rules', 'payload.productId': productId })).toBe(0);
  });

  it('refuses a rule by time whose threshold is out of range, and one that names the closed category', async () => {
    const refused = async (trigger: Record<string, unknown>) => w.problem(await w.as(w.http.post(rules()), admin).send({ name: 'Mal', trigger, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }).expect(422));
    expect(await refused({ type: 'TIME', after: { amount: 0, unit: 'HOURS' }, status: null })).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'trigger', reason: 'OUT_OF_RANGE' });
    expect(await refused({ type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'CLOSED', statusId: null } })).toMatchObject({ code: 'INVALID_AUTOMATION_RULE', field: 'trigger' });
  });
});
