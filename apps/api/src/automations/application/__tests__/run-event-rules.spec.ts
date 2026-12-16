import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryAutomationRuleRunLog, InMemoryAutomationTicketTally } from '../../../../test/fakes/in-memory-automation-runs.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AutomationTicketFacts } from '../../domain/automation-conditions.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../../domain/automation-rule-run.js';
import type { AutomationActionOutcome } from '../../domain/automation-rule-run.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationEvent, AutomationRuleDefinition, AutomationTrigger } from '../../domain/automation-rule.js';
import type { AutomationAgentNoticeCommand, AutomationAgentNotifier } from '../ports/automation-agent.notifier.js';
import type { AutomationQuickReplyDirectory } from '../ports/automation-quick-reply.directory.js';
import type { AutomationCustomerNoticeCommand, AutomationTicketChangeCommand, AutomationTicketGateway, AutomationTimeCandidate } from '../ports/automation-ticket.gateway.js';
import { AUTOMATION_TICKET_LIMIT_REACHED, automationCorrelationOf } from '../automation-rule-executor.js';
import { RunEventRules } from '../run-event-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const EVENT = '00000000-0000-7000-8000-0000000000a9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const WAITING = '00000000-0000-7000-8000-0000000000c4';
const TOPIC = '00000000-0000-7000-8000-0000000000c7';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const ADMIN = '00000000-0000-7000-8000-0000000000e9';

/** The ticket as ticketing answers it, changed by what the rules ask (a refusal is set per change type). */
class FakeTickets implements AutomationTicketGateway {
  facts: AutomationTicketFacts | undefined = {
    ticketId: TICKET,
    productId: PRODUCT,
    channel: 'EMAIL',
    origin: 'NEW',
    topicId: null,
    priority: 'NORMAL',
    assigneeId: null,
    ownerTeamId: TEAM,
    companyId: null,
    statusId: STATUS,
    statusCategory: 'OPEN',
    sla: { FIRST_RESPONSE: null, RESOLUTION: null },
    statusEnteredAt: new Date('2026-10-24T09:00:00.000Z'),
    tagIds: [],
    companyTagIds: [],
    aliasId: null,
    customFields: [], customerRequiredFields: 'COMPLETE',
  };
  readonly changes: AutomationTicketChangeCommand[] = [];
  readonly notices: AutomationCustomerNoticeCommand[] = [];
  readonly refusals = new Map<string, string>();

  noticeCustomer(command: AutomationCustomerNoticeCommand): Promise<AutomationActionOutcome> {
    this.notices.push(command);
    return Promise.resolve({ outcome: 'DONE' });
  }

  factsOf(): Promise<Option<AutomationTicketFacts>> {
    return Promise.resolve(this.facts === undefined ? None : Some({ ...this.facts }));
  }

  ticketsInStatusBefore(): Promise<readonly AutomationTimeCandidate[]> {
    return Promise.resolve([]); // the rules by event never walk tickets
  }

  change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome> {
    this.changes.push(command);
    const refusal = this.refusals.get(command.change.type);
    if (refusal !== undefined) return Promise.resolve({ outcome: 'REFUSED', code: refusal });
    const facts = this.facts as AutomationTicketFacts;
    const { change } = command;
    if (change.type === 'SET_PRIORITY') {
      if (facts.priority === change.priority) return Promise.resolve({ outcome: 'UNCHANGED' });
      this.facts = { ...facts, priority: change.priority };
    }
    if (change.type === 'SET_ASSIGNEE') this.facts = { ...facts, assigneeId: change.agentId };
    if (change.type === 'SET_TOPIC') this.facts = { ...facts, topicId: change.topicId };
    if (change.type === 'SET_STATUS') this.facts = { ...facts, statusId: change.statusId };
    if (change.type === 'SET_STATUS_CATEGORY') this.facts = { ...facts, statusId: SOLVED, statusCategory: change.category };
    if (change.type === 'ADD_TICKET_TAG') this.facts = { ...facts, tagIds: [...facts.tagIds, change.tagId] };
    return Promise.resolve({ outcome: 'DONE' });
  }
}

const QUICK_REPLY = '00000000-0000-7000-8000-0000000000f1';
const ARCHIVED_REPLY = '00000000-0000-7000-8000-0000000000f2';

/** The active PRODUCT replies of the product (ADR-0080): one, with fields to fill. */
class FakeQuickReplies implements AutomationQuickReplyDirectory {
  isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean> {
    return Promise.resolve(productId === PRODUCT && quickReplyId === QUICK_REPLY);
  }

  productReplyTextOf(productId: string, quickReplyId: string): Promise<Option<string>> {
    return Promise.resolve(productId === PRODUCT && quickReplyId === QUICK_REPLY ? Some('Hola {{contact.firstName}}, lo ve {{agent.displayName}}') : None);
  }
}

/** Records what the rules ask to tell; somebody is always there to tell. */
class FakeNotifier implements AutomationAgentNotifier {
  readonly notices: AutomationAgentNoticeCommand[] = [];
  notify(command: AutomationAgentNoticeCommand): Promise<AutomationActionOutcome> {
    this.notices.push(command);
    return Promise.resolve({ outcome: 'DONE' });
  }
}

const clock = new FakeClock(new Date('2026-10-24T12:00:00.000Z'));
const ids = new FakeIdGenerator();
const contexts = new DefaultDomainContextFactory(clock, ids);
const adminCtx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } });

const definition = (overrides: Partial<AutomationRuleDefinition> = {}): AutomationRuleDefinition => ({
  name: 'Urgentes a Ada',
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  ...overrides,
});

describe('RunEventRules', () => {
  let rules: InMemoryAutomationRuleRepository;
  let orders: InMemoryAutomationRuleOrderRepository;
  let tickets: FakeTickets;
  let runs: InMemoryAutomationRuleRunLog;
  let tally: InMemoryAutomationTicketTally;
  let events: InMemoryEventRecorder;
  let logger: FakeAppLogger;
  let notifier: FakeNotifier;
  let run: RunEventRules;

  /** Saves the rules in the order given, as the administration does. */
  async function given(...definitions: Array<Partial<AutomationRuleDefinition> & { enabled?: boolean }>): Promise<string[]> {
    const order = AutomationRuleOrder.empty(PRODUCT);
    const created: string[] = [];
    for (const { enabled = true, ...overrides } of definitions) {
      const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled, ...definition(overrides) }, adminCtx()));
      expectOk(await rules.save(rule));
      order.append(rule.id);
      created.push(rule.id);
    }
    expectOk(await orders.save(order));
    return created;
  }

  const runOn = (event: AutomationEvent = 'TICKET_CREATED') =>
    run.execute({ tenantId: TEST_TENANT_ID, event, ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT });

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    orders = new InMemoryAutomationRuleOrderRepository();
    tickets = new FakeTickets();
    runs = new InMemoryAutomationRuleRunLog();
    tally = new InMemoryAutomationTicketTally();
    events = new InMemoryEventRecorder();
    logger = new FakeAppLogger();
    notifier = new FakeNotifier();
    run = new RunEventRules({ rules, orders, tickets, quickReplies: new FakeQuickReplies(), agents: notifier, runs, tally, events, contexts, logger });
  });

  it('applies a matching rule with its own actor and the chain of the automation, and logs the run', async () => {
    const [ruleId] = await given({});
    await runOn();
    expect(tickets.changes).toEqual([
      {
        actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId },
        ticketId: TICKET,
        change: { type: 'SET_PRIORITY', priority: 'URGENT' },
        correlationId: automationCorrelationOf(EVENT),
      },
    ]);
    expect(runs.all()).toEqual([
      expect.objectContaining({ ruleId, productId: PRODUCT, ticketId: TICKET, event: 'TICKET_CREATED', triggerEventId: EVENT, ranAt: clock.now(), actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'URGENT' } }] }),
    ]);
  });

  it('leaves out disabled rules, rules of another event, time rules and rules whose conditions do not hold', async () => {
    await given(
      { enabled: false },
      { trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' } },
      { trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null } },
      { conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'WEB' }], any: [] } },
    );
    await runOn();
    expect(tickets.changes).toEqual([]);
    expect(runs.all()).toEqual([]);
  });

  it('applies every matching rule in the order of the list, and stops after one that says so', async () => {
    const [first, second] = await given(
      { actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }] },
      { actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: true },
      { actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] },
    );
    await runOn();
    expect(tickets.changes.map((change) => [change.actor.ruleId, change.change.type])).toEqual([
      [first, 'SET_ASSIGNEE'],
      [second, 'SET_PRIORITY'],
    ]);
  });

  it('reads the ticket again after a rule changed it, so a later rule sees the change', async () => {
    await given({ actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] }, { conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] }, actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }] });
    await runOn();
    expect(tickets.changes.map((change) => change.change.type)).toEqual(['SET_PRIORITY', 'SET_ASSIGNEE']);
  });

  it('logs a refused action with its code and goes on with the other actions and rules', async () => {
    const [first, second] = await given({ actions: [{ type: 'SET_STATUS_CATEGORY', category: 'SOLVED' }, { type: 'SET_ASSIGNEE', agentId: ADA }] }, { actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    tickets.refusals.set('SET_STATUS_CATEGORY', 'NO_TRANSITION_TO_CATEGORY');
    await runOn();
    expect(runs.all().map((entry) => [entry.ruleId, entry.actions])).toEqual([
      [first, [{ type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'NO_TRANSITION_TO_CATEGORY' }, { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: null, to: ADA } }]],
      [second, [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }]],
    ]);
  });

  describe('what each action changed (ADR-0148 §1)', () => {
    const actionsOf = () => runs.all().flatMap((entry) => entry.actions);

    it('logs the value each field had and the one it has, by id or code, the status a category led to included', async () => {
      await given(
        {
          actions: [
            { type: 'SET_PRIORITY', priority: 'HIGH' },
            { type: 'SET_ASSIGNEE', agentId: ADA },
            { type: 'SET_TOPIC', topicId: TOPIC },
            { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' },
          ],
        },
        { actions: [{ type: 'SET_STATUS', statusId: WAITING }] },
      );
      await runOn();
      expect(actionsOf()).toEqual([
        { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } },
        { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: null, to: ADA } },
        { type: 'SET_TOPIC', outcome: 'DONE', change: { from: null, to: TOPIC } },
        { type: 'SET_STATUS_CATEGORY', outcome: 'DONE', change: { from: STATUS, to: SOLVED } },
        { type: 'SET_STATUS', outcome: 'DONE', change: { from: SOLVED, to: WAITING } },
      ]);
    });

    it('reads the value before each rule, so two changes of one field follow each other', async () => {
      await given({ actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] }, { actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] });
      await runOn();
      expect(actionsOf().map((action) => action.change)).toEqual([{ from: 'NORMAL', to: 'HIGH' }, { from: 'HIGH', to: 'URGENT' }]);
    });

    it('logs the value the ticket already had for a change that was not needed, and none for a refused one', async () => {
      await given({ actions: [{ type: 'SET_PRIORITY', priority: 'NORMAL' }, { type: 'SET_TOPIC', topicId: TOPIC }] });
      tickets.refusals.set('SET_TOPIC', 'TOPIC_NOT_AVAILABLE');
      await runOn();
      expect(actionsOf()).toEqual([
        { type: 'SET_PRIORITY', outcome: 'UNCHANGED', change: { from: 'NORMAL', to: 'NORMAL' } },
        { type: 'SET_TOPIC', outcome: 'REFUSED', code: 'TOPIC_NOT_AVAILABLE' },
      ]);
    });

    it('logs no value for a note, a tag or a notice: they change no field', async () => {
      await given({
        actions: [
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar' } },
          { type: 'ADD_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000d8' },
          { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' },
        ],
      });
      await runOn();
      expect(actionsOf().every((action) => action.outcome === 'DONE' && !('change' in action))).toBe(true);
    });
  });

  // ADR-0091 §5: «la empresa tiene "riesgo de churn" → etiqueta "seguimiento comercial"»: one tag per action, through ticketing, with the rule's actor and chain.
  // ADR-0149: «derivado a TI → etiqueta Tecnología».
  describe('«Se deriva a un equipo» (ADR-0149)', () => {
    const TECH = '00000000-0000-7000-8000-0000000000b7';
    const TECH_TAG = '00000000-0000-7000-8000-0000000000d6';
    const escalated: AutomationTrigger = { type: 'EVENT', event: 'ESCALATED_TO_TEAM' };
    const tagTech: Partial<AutomationRuleDefinition> = { trigger: escalated, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TECH }], any: [] }, actions: [{ type: 'ADD_TICKET_TAG', tagId: TECH_TAG }] };
    const escalatedTo = (escalationTeamId: string) => run.execute({ tenantId: TEST_TENANT_ID, event: 'ESCALATED_TO_TEAM', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT, escalationTeamId });

    it('tags a ticket that reached the team the rule names, also after a rule that changed the ticket', async () => {
      const [, ruleId] = await given({ trigger: escalated, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] }, tagTech);
      await escalatedTo(TECH);
      expect(tickets.changes.map(({ change }) => change)).toEqual([{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'ADD_TICKET_TAG', tagId: TECH_TAG }]);
      expect(runs.all().find((entry) => entry.ruleId === ruleId)).toEqual(expect.objectContaining({ ticketId: TICKET, event: 'ESCALATED_TO_TEAM', triggerEventId: EVENT }));
    });

    it('leaves a ticket that reached another team as it is', async () => {
      await given(tagTech);
      await escalatedTo(TEAM);
      expect(tickets.changes).toEqual([]);
      expect(runs.all()).toEqual([]);
    });
  });

  // ADR-0154 §3-§4: "origen resuelto → nota en la solicitud", on the dependent ticket, with the state the origin ended in.
  describe('«Termina el ticket de origen» (ADR-0154)', () => {
    const ended: AutomationTrigger = { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' };
    const noteWhenSolved: Partial<AutomationRuleDefinition> = { trigger: ended, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] };
    const endedAs = (originState: 'SOLVED' | 'CLOSED' | 'DISCARDED', triggerEventId = EVENT) => run.execute({ tenantId: TEST_TENANT_ID, event: 'ORIGIN_TICKET_ENDED', ticketId: TICKET, productId: PRODUCT, triggerEventId, originState });

    it('runs a rule without the condition in all three cases', async () => {
      await given({ trigger: ended, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
      // Each end is its own event: the end of the origin in one state, then in another, runs the rule again.
      await endedAs('SOLVED', '00000000-0000-7000-8000-0000000000f1');
      await endedAs('CLOSED', '00000000-0000-7000-8000-0000000000f2');
      await endedAs('DISCARDED', '00000000-0000-7000-8000-0000000000f3');
      expect(runs.all()).toHaveLength(3);
    });

    it('runs the rule that asks for the state the origin ended in, and leaves the ticket alone for any other', async () => {
      await given(noteWhenSolved);
      await endedAs('CLOSED', '00000000-0000-7000-8000-0000000000f2');
      await endedAs('DISCARDED', '00000000-0000-7000-8000-0000000000f3');
      expect(tickets.changes).toEqual([]);
      await endedAs('SOLVED');
      expect(tickets.changes.map(({ change }) => change)).toEqual([{ type: 'SET_PRIORITY', priority: 'HIGH' }]);
      expect(runs.all()).toEqual([expect.objectContaining({ ticketId: TICKET, event: 'ORIGIN_TICKET_ENDED', triggerEventId: EVENT })]);
    });

    it('answers "is not" with every state but the one it names', async () => {
      await given({ ...noteWhenSolved, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'SOLVED' }], any: [] } });
      await endedAs('SOLVED');
      expect(tickets.changes).toEqual([]);
      await endedAs('CLOSED', '00000000-0000-7000-8000-0000000000f2');
      expect(tickets.changes).toHaveLength(1);
    });

    it('runs nothing for a ticket that is not there, like any other trigger', async () => {
      await given(noteWhenSolved);
      tickets.facts = undefined;
      await endedAs('SOLVED');
      expect(tickets.changes).toEqual([]);
      expect(runs.all()).toEqual([]);
    });

    it('does not take the state of the origin for the product of a request, nor the other way round', async () => {
      await given({ trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
      await endedAs('SOLVED');
      expect(runs.all()).toEqual([]);
    });
  });

  // ADR-0151: "pedido a TI → etiqueta Tecnología", on the origin ticket.
  describe('«Se abre una solicitud interna» (ADR-0151)', () => {
    const IT = '00000000-0000-7000-8000-0000000000ac';
    const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ad';
    const TECH_TAG = '00000000-0000-7000-8000-0000000000d6';
    const requested: AutomationTrigger = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };
    const tagTech: Partial<AutomationRuleDefinition> = { trigger: requested, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: IT }], any: [] }, actions: [{ type: 'ADD_TICKET_TAG', tagId: TECH_TAG }] };
    const requestedTo = (internalRequestProductId: string) => run.execute({ tenantId: TEST_TENANT_ID, event: 'INTERNAL_REQUEST_OPENED', ticketId: TICKET, productId: PRODUCT, triggerEventId: EVENT, internalRequestProductId });

    it('tags the ticket a request went out from to the product the rule names, also after a rule that changed the ticket', async () => {
      const [, ruleId] = await given({ trigger: requested, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] }, tagTech);
      await requestedTo(IT);
      expect(tickets.changes.map(({ change }) => change)).toEqual([{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'ADD_TICKET_TAG', tagId: TECH_TAG }]);
      expect(runs.all().find((entry) => entry.ruleId === ruleId)).toEqual(expect.objectContaining({ ticketId: TICKET, event: 'INTERNAL_REQUEST_OPENED', triggerEventId: EVENT }));
    });

    it('leaves a ticket whose request went to another product as it is', async () => {
      await given(tagTech);
      await requestedTo(OTHER_PRODUCT);
      expect(tickets.changes).toEqual([]);
      expect(runs.all()).toEqual([]);
    });
  });

  it('adds and removes a ticket tag through ticketing when the company has a tag, and a later rule sees the tag', async () => {
    const [CHURN, FOLLOW_UP, LEGACY] = ['00000000-0000-7000-8000-0000000000d7', '00000000-0000-7000-8000-0000000000d8', '00000000-0000-7000-8000-0000000000d9'];
    tickets.facts = { ...(tickets.facts as AutomationTicketFacts), companyTagIds: [CHURN] };
    const [ruleId] = await given(
      { conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: CHURN }], any: [] }, actions: [{ type: 'ADD_TICKET_TAG', tagId: FOLLOW_UP }, { type: 'REMOVE_TICKET_TAG', tagId: LEGACY }] },
      { conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: FOLLOW_UP }], any: [] }, actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }] },
    );
    await runOn();
    expect(tickets.changes.map(({ actor, change, correlationId }) => [actor.ruleId === ruleId, change, correlationId])).toEqual([
      [true, { type: 'ADD_TICKET_TAG', tagId: FOLLOW_UP }, automationCorrelationOf(EVENT)],
      [true, { type: 'REMOVE_TICKET_TAG', tagId: LEGACY }, automationCorrelationOf(EVENT)],
      [false, { type: 'SET_ASSIGNEE', agentId: ADA }, automationCorrelationOf(EVENT)],
    ]);
    expect(await tally.changesOf(TICKET)).toBe(3); // a tag is a change of the ticket: it counts toward the limit (ADR-0085 §4)
  });

  it('logs a tag archived since the rule was written as not applicable, and goes on with the other actions', async () => {
    const [ruleId] = await given({ actions: [{ type: 'ADD_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000d8' }, { type: 'SET_PRIORITY', priority: 'HIGH' }] });
    tickets.refusals.set('ADD_TICKET_TAG', 'TAG_NOT_AVAILABLE');
    await runOn();
    expect(runs.all().map((entry) => [entry.ruleId, entry.actions])).toEqual([[ruleId, [{ type: 'ADD_TICKET_TAG', outcome: 'REFUSED', code: 'TAG_NOT_AVAILABLE' }, { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }]]]);
  });

  it('runs nothing for a ticket ticketing does not answer (in triage, discarded, gone)', async () => {
    await given({});
    tickets.facts = undefined;
    await runOn();
    expect(runs.all()).toEqual([]);
  });

  describe('ADD_INTERNAL_NOTE (§3)', () => {
    it('leaves the rule\'s own text as a note', async () => {
      await given({ actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar la factura' } }] });
      await runOn();
      expect(tickets.changes.map((change) => change.change)).toEqual([{ type: 'ADD_INTERNAL_NOTE', triggerEventId: EVENT, actionIndex: 0, note: { kind: 'TEXT', text: 'Revisar la factura' } }]);
    });

    it('leaves the text of a PRODUCT quick reply as a note, with the rule\'s name for the agent', async () => {
      await given({ name: 'Facturas al equipo', actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: QUICK_REPLY } }] });
      await runOn();
      expect(tickets.changes.map((change) => change.change)).toEqual([
        { type: 'ADD_INTERNAL_NOTE', triggerEventId: EVENT, actionIndex: 0, note: { kind: 'QUICK_REPLY', template: 'Hola {{contact.firstName}}, lo ve {{agent.displayName}}', authorName: 'Facturas al equipo' } },
      ]);
    });

    it('logs a quick reply that is no longer an active product reply as refused, and leaves no note', async () => {
      await given({ actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: ARCHIVED_REPLY } }, { type: 'SET_PRIORITY', priority: 'HIGH' }] });
      await runOn();
      expect(tickets.changes.map((change) => change.change.type)).toEqual(['SET_PRIORITY']);
      expect(runs.all()[0]?.actions).toEqual([
        { type: 'ADD_INTERNAL_NOTE', outcome: 'REFUSED', code: 'AUTOMATION_RULE_QUICK_REPLY_UNAVAILABLE' },
        { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } },
      ]);
    });
  });

  describe('NOTIFY_AGENTS (§3)', () => {
    it('asks to tell the agents of the rule, with the ticket as the rule saw it, its name and text, keyed by the event', async () => {
      const [ruleId] = await given({ name: 'Avisar', actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }, { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'Revisar hoy' }] });
      await runOn();
      expect(notifier.notices).toEqual([
        { actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId }, ticketId: TICKET, recipients: { kind: 'ASSIGNEE' }, assigneeId: ADA, ownerTeamId: TEAM, ruleName: 'Avisar', text: 'Revisar hoy', triggerEventId: EVENT },
      ]);
      expect(await tally.changesOf(TICKET)).toBe(1); // the notice is not an automatic change of the ticket
    });
  });

  describe('SEND_CUSTOMER_NOTICE (§3, golden rule 1)', () => {
    it('asks ticketing for the rule\'s system notice to the customer, keyed by the event, without counting it', async () => {
      const [ruleId] = await given({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' }] });
      await runOn();
      expect(tickets.notices).toEqual([{ actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId }, ticketId: TICKET, triggerEventId: EVENT, event: 'TICKET_CREATED' }]);
      expect(tickets.changes).toEqual([]);
      expect(await tally.changesOf(TICKET)).toBe(0);
    });

    it('keeps sending it once the ticket reached the limit of automatic changes', async () => {
      await given({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' }] });
      tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT);
      await runOn();
      expect(tickets.notices).toHaveLength(1);
      expect(runs.all()[0]?.actions).toEqual([{ type: 'SEND_CUSTOMER_NOTICE', outcome: 'DONE' }]);
    });
  });

  describe('the limit of automatic changes per ticket', () => {
    it('counts the changes that wrote something, never the unchanged ones', async () => {
      await given({ actions: [{ type: 'SET_PRIORITY', priority: 'NORMAL' }, { type: 'SET_ASSIGNEE', agentId: ADA }] });
      await runOn();
      expect(await tally.changesOf(TICKET)).toBe(1);
    });

    it('counts each change of an event once, when the event is handled again (a retried or redelivered event)', async () => {
      await given({ actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }, { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'x' } }] });
      await runOn();
      await runOn();
      expect(await tally.changesOf(TICKET)).toBe(2);
    });

    it('flags the ticket once it reaches the limit, and changes nothing more of it', async () => {
      const [ruleId] = await given({ actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }, { type: 'SET_PRIORITY', priority: 'URGENT' }, { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'x' }] });
      tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT - 1);
      await runOn();
      expect(tickets.changes.map((change) => change.change.type)).toEqual(['SET_ASSIGNEE']);
      expect(runs.all()[0]?.actions).toEqual([
        { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: null, to: ADA } },
        { type: 'SET_PRIORITY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' },
        { type: 'NOTIFY_AGENTS', outcome: 'DONE' }, // notices keep going past the limit
      ]);
      expect(events.events.map((event) => [event.type, event.payload, event.actor])).toEqual([[AUTOMATION_TICKET_LIMIT_REACHED, { ticketId: TICKET, productId: PRODUCT, ruleId }, { type: 'AUTOMATION', id: ruleId }]]);
      expect(logger.warnings.map((line) => line.event)).toEqual(['automation_ticket_limit_reached']);
    });

    // ADR-0144 §2: the exact status counts to the limit as every other change of the ticket.
    it('counts a change to an exact status to the limit', async () => {
      await given({ actions: [{ type: 'SET_STATUS', statusId: STATUS }, { type: 'SET_PRIORITY', priority: 'URGENT' }] });
      tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT - 1);
      await runOn();
      expect(tickets.changes.map((change) => change.change)).toEqual([{ type: 'SET_STATUS', statusId: STATUS }]);
      expect(await tally.changesOf(TICKET)).toBe(AUTOMATION_TICKET_CHANGE_LIMIT);
      expect(runs.all()[0]?.actions).toEqual([{ type: 'SET_STATUS', outcome: 'DONE', change: { from: STATUS, to: STATUS } }, { type: 'SET_PRIORITY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' }]);
    });

    it('flags the ticket once when the event that reached the limit is handled again (a retried or redelivered event)', async () => {
      const [ruleId] = await given({ actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }] });
      tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT - 1);
      await runOn();
      await runOn();
      expect(await tally.changesOf(TICKET)).toBe(AUTOMATION_TICKET_CHANGE_LIMIT);
      expect(events.events.map((event) => [event.type, event.payload])).toEqual([[AUTOMATION_TICKET_LIMIT_REACHED, { ticketId: TICKET, productId: PRODUCT, ruleId }]]);
      expect(logger.warnings.map((line) => line.event)).toEqual(['automation_ticket_limit_reached']);
      expect(tickets.changes).toHaveLength(1); // handled again, the ticket is at the limit: the change is refused, not repeated
    });
  });
});
