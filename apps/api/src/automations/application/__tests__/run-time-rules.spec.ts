import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryAutomationRuleRunLog, InMemoryAutomationTicketTally, InMemoryAutomationTimeRuleApplications } from '../../../../test/fakes/in-memory-automation-runs.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AutomationTicketFacts } from '../../domain/automation-conditions.js';
import { AutomationRuleOrder } from '../../domain/automation-rule-order.js';
import type { AutomationActionOutcome } from '../../domain/automation-rule-run.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';
import type { AutomationAgentNoticeCommand, AutomationAgentNotifier } from '../ports/automation-agent.notifier.js';
import type { AutomationQuickReplyDirectory } from '../ports/automation-quick-reply.directory.js';
import type { AutomationCustomerNoticeCommand, AutomationTicketChangeCommand, AutomationTicketGateway, AutomationTimeCandidate, AutomationTimeQuery } from '../ports/automation-ticket.gateway.js';
import { RUN_TIME_RULES_TASK, RunTimeRules, timeRulesTaskOf } from '../run-time-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SOLVED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c6';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const ADMIN = '00000000-0000-7000-8000-0000000000e9';
const HOUR_MS = 3_600_000;

const NOW = new Date('2026-10-25T12:00:00.000Z');
const hoursAgo = (hours: number): Date => new Date(NOW.getTime() - hours * HOUR_MS);
const ticketId = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const aTicket = (n: number, overrides: Partial<AutomationTicketFacts> = {}): AutomationTicketFacts => ({
  ticketId: ticketId(n),
  productId: PRODUCT,
  channel: 'EMAIL',
  origin: 'NEW',
  topicId: null,
  priority: 'NORMAL',
  assigneeId: null,
  ownerTeamId: TEAM,
  companyId: null,
  statusId: SOLVED_STATUS,
  statusCategory: 'SOLVED',
  sla: { FIRST_RESPONSE: null, RESOLUTION: null },
  statusEnteredAt: hoursAgo(100),
  tagIds: [],
  companyTagIds: [],
  aliasId: null,
  customFields: [], customerRequiredFields: 'COMPLETE',
  ...overrides,
});

/** The tickets of ticketing as a rule by time sees them: answered and walked as the repository does, changed by what the rules ask. */
class FakeTickets implements AutomationTicketGateway {
  readonly tickets = new Map<string, AutomationTicketFacts>();
  readonly changes: AutomationTicketChangeCommand[] = [];
  readonly notices: AutomationCustomerNoticeCommand[] = [];
  /** Tickets whose next change throws a conflict, as ticketing does when another writer won. */
  readonly conflicts = new Set<string>();

  add(...tickets: AutomationTicketFacts[]): void {
    for (const ticket of tickets) this.tickets.set(ticket.ticketId, ticket);
  }

  factsOf(id: string): Promise<Option<AutomationTicketFacts>> {
    const facts = this.tickets.get(id);
    return Promise.resolve(facts === undefined ? None : Some({ ...facts }));
  }

  ticketsInStatusBefore(query: AutomationTimeQuery, limit: number, after?: AutomationTimeCandidate): Promise<readonly AutomationTimeCandidate[]> {
    const order = (a: AutomationTimeCandidate, b: AutomationTimeCandidate): number => a.statusEnteredAt.getTime() - b.statusEnteredAt.getTime() || a.ticketId.localeCompare(b.ticketId);
    const found = [...this.tickets.values()]
      .filter((t) => t.productId === query.productId && t.statusCategory !== 'CLOSED' && t.statusEnteredAt < query.enteredBefore)
      .filter((t) => query.status === null || (t.statusCategory === query.status.category && (query.status.statusId === null || t.statusId === query.status.statusId)))
      .map((t) => ({ ticketId: t.ticketId, statusEnteredAt: t.statusEnteredAt }))
      .filter((t) => after === undefined || order(after, t) < 0)
      .sort(order);
    return Promise.resolve(found.slice(0, limit));
  }

  change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome> {
    if (this.conflicts.delete(command.ticketId)) return Promise.reject(new ConcurrencyError('Ticket', command.ticketId));
    this.changes.push(command);
    const facts = this.tickets.get(command.ticketId) as AutomationTicketFacts;
    const { change } = command;
    if (change.type === 'SET_STATUS_CATEGORY') this.tickets.set(command.ticketId, { ...facts, statusId: CLOSED_STATUS, statusCategory: change.category, statusEnteredAt: NOW });
    if (change.type === 'SET_PRIORITY') this.tickets.set(command.ticketId, { ...facts, priority: change.priority });
    return Promise.resolve({ outcome: 'DONE' });
  }

  noticeCustomer(command: AutomationCustomerNoticeCommand): Promise<AutomationActionOutcome> {
    this.notices.push(command);
    return Promise.resolve({ outcome: 'DONE' });
  }
}

class NoQuickReplies implements AutomationQuickReplyDirectory {
  isProductReplyOf(): Promise<boolean> {
    return Promise.resolve(false);
  }

  productReplyTextOf(): Promise<Option<string>> {
    return Promise.resolve(None);
  }
}

class FakeNotifier implements AutomationAgentNotifier {
  readonly notices: AutomationAgentNoticeCommand[] = [];
  notify(command: AutomationAgentNoticeCommand): Promise<AutomationActionOutcome> {
    this.notices.push(command);
    return Promise.resolve({ outcome: 'DONE' });
  }
}

const closeSolved = (overrides: Partial<AutomationRuleDefinition> = {}): AutomationRuleDefinition => ({
  name: 'Cerrar los resueltos tras 4 días',
  trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
  stopProcessing: false,
  ...overrides,
});

describe('RunTimeRules (ADR-0085 §1, §4: the hourly check of the rules by time)', () => {
  const clock = new FakeClock(NOW);
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const adminCtx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } });
  let rules: InMemoryAutomationRuleRepository;
  let orders: InMemoryAutomationRuleOrderRepository;
  let tickets: FakeTickets;
  let runs: InMemoryAutomationRuleRunLog;
  let tally: InMemoryAutomationTicketTally;
  let logger: FakeAppLogger;
  let notifier: FakeNotifier;
  let applications: InMemoryAutomationTimeRuleApplications;

  const runner = (limits: { perRule?: number; page?: number } = {}) =>
    new RunTimeRules({
      rules,
      orders,
      tickets,
      quickReplies: new NoQuickReplies(),
      agents: notifier,
      runs,
      tally,
      events: new InMemoryEventRecorder(),
      contexts,
      logger,
      unitOfWork: new InMemoryUnitOfWork(),
      applications,
      ...limits,
    });
  const pass = (limits: { perRule?: number; page?: number } = {}) => runner(limits).execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });

  /** Saves the rules in the order given, as the administration does. */
  async function given(...definitions: Array<Partial<AutomationRuleDefinition> & { enabled?: boolean; productId?: string }>): Promise<string[]> {
    const created: string[] = [];
    for (const { enabled = true, productId = PRODUCT, ...overrides } of definitions) {
      const rule = expectOk(AutomationRule.create({ productId, enabled, ...closeSolved(overrides) }, adminCtx()));
      expectOk(await rules.save(rule));
      const order = (await orders.findByProduct(productId)).unwrapOr(AutomationRuleOrder.empty(productId));
      order.append(rule.id);
      expectOk(await orders.save(order));
      created.push(rule.id);
    }
    return created;
  }

  const changed = () => tickets.changes.map((change) => [change.actor.ruleId, change.ticketId, change.change.type]);

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    orders = new InMemoryAutomationRuleOrderRepository();
    tickets = new FakeTickets();
    runs = new InMemoryAutomationRuleRunLog();
    tally = new InMemoryAutomationTicketTally();
    logger = new FakeAppLogger();
    notifier = new FakeNotifier();
    applications = new InMemoryAutomationTimeRuleApplications();
  });

  it('is one task per product, due when asked, which a second scheduling while one is pending does not repeat', () => {
    expect(timeRulesTaskOf(PRODUCT, NOW)).toEqual({ type: RUN_TIME_RULES_TASK, payload: { productId: PRODUCT }, runAt: NOW, dedupeKey: `${RUN_TIME_RULES_TASK}:${PRODUCT}` });
  });

  it('applies a rule by time to the tickets in its status for more than its threshold, with its own actor, and logs a run of no event', async () => {
    const [ruleId] = await given({});
    tickets.add(aTicket(1, { statusEnteredAt: hoursAgo(97) }), aTicket(2, { statusEnteredAt: hoursAgo(95) }), aTicket(3, { statusCategory: 'WAITING_CUSTOMER', statusEnteredAt: hoursAgo(200) }));
    await pass();
    expect(tickets.changes).toEqual([
      expect.objectContaining({ actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId }, ticketId: ticketId(1), change: { type: 'SET_STATUS_CATEGORY', category: 'CLOSED' } }),
    ]);
    const [run] = runs.all();
    expect(run).toEqual(expect.objectContaining({ ruleId, productId: PRODUCT, ticketId: ticketId(1), event: null, ranAt: NOW, actions: [{ type: 'SET_STATUS_CATEGORY', outcome: 'DONE', change: { from: SOLVED_STATUS, to: CLOSED_STATUS } }] }));
    // «Sin encadenar» (§4): the change is made in the chain of the application, which the rules by event never run on.
    expect(tickets.changes[0]?.correlationId).toBe(`automation:${run?.triggerEventId}`);
  });

  it('answers when to run again: in an hour while the product has an enabled rule by time, never once it has none', async () => {
    await given({ enabled: false }, { trigger: { type: 'EVENT', event: 'TICKET_CREATED' } });
    expect(await pass()).toEqual({ nextRunAt: null });
    await given({});
    expect(await pass()).toEqual({ nextRunAt: new Date(NOW.getTime() + HOUR_MS) });
  });

  it('leaves out disabled rules, rules by event, rules of another product and tickets whose conditions do not hold', async () => {
    await given(
      { enabled: false },
      { trigger: { type: 'EVENT', event: 'STATUS_CHANGED' } },
      { productId: OTHER_PRODUCT },
      { conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] } },
    );
    tickets.add(aTicket(1), aTicket(2, { productId: OTHER_PRODUCT }));
    await pass();
    expect(tickets.changes).toEqual([]);
    expect(runs.all()).toEqual([]);
  });

  it('never looks at a closed ticket, even for a rule of any status', async () => {
    await given({ trigger: { type: 'TIME', after: { amount: 1, unit: 'HOURS' }, status: null }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] });
    tickets.add(aTicket(1, { statusCategory: 'CLOSED' }), aTicket(2, { statusCategory: 'OPEN' }));
    await pass();
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(2)]);
  });

  it('applies the rules in the order of the list and, for a ticket a rule that says «no seguir» applied to, no later rule', async () => {
    const [first, second] = await given(
      { actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: true, conditions: { all: [{ field: 'ASSIGNEE', operator: 'IS', value: ADA }], any: [] } },
      { actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] },
    );
    tickets.add(aTicket(1, { assigneeId: ADA }), aTicket(2));
    await pass();
    expect(changed()).toEqual([
      [first, ticketId(1), 'SET_PRIORITY'],
      [second, ticketId(2), 'SET_PRIORITY'],
    ]);
  });

  it('applies a rule to at most its cap of tickets in a pass, oldest in their status first; the next pass takes the rest', async () => {
    await given({});
    tickets.add(aTicket(1, { statusEnteredAt: hoursAgo(98) }), aTicket(2, { statusEnteredAt: hoursAgo(120) }), aTicket(3, { statusEnteredAt: hoursAgo(110) }));
    await pass({ perRule: 2, page: 1 });
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(2), ticketId(3)]);
    await pass({ perRule: 2, page: 1 });
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(2), ticketId(3), ticketId(1)]);
  });

  it('counts toward the cap only the tickets the rule applied to, walking on past the ones whose conditions do not hold', async () => {
    await given({ conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] } });
    tickets.add(aTicket(1, { statusEnteredAt: hoursAgo(300) }), aTicket(2, { statusEnteredAt: hoursAgo(200) }), aTicket(3, { priority: 'URGENT', statusEnteredAt: hoursAgo(100) }));
    await pass({ perRule: 1, page: 1 });
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(3)]);
  });

  it('re-reads the ticket before applying: one an earlier rule moved out of the status is not touched by a later one', async () => {
    const [first] = await given({}, { actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }] });
    tickets.add(aTicket(1));
    await pass();
    expect(changed()).toEqual([[first, ticketId(1), 'SET_STATUS_CATEGORY']]);
  });

  it('runs every action through the executor of the rules by event: a customer notice and a notice to agents too', async () => {
    const [ruleId] = await given({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Su ticket {{ticket.number}} sigue resuelto' }, { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Revisar' }] });
    tickets.add(aTicket(1));
    await pass();
    const triggerEventId = runs.all()[0]?.triggerEventId;
    expect(tickets.notices).toEqual([{ actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId }, ticketId: ticketId(1), triggerEventId, event: null }]);
    expect(notifier.notices.map((notice) => [notice.ticketId, notice.ownerTeamId, notice.triggerEventId])).toEqual([[ticketId(1), TEAM, triggerEventId]]);
  });

  it('goes on with the next ticket when another writer won the ticket, which the next pass takes again', async () => {
    await given({});
    tickets.add(aTicket(1, { statusEnteredAt: hoursAgo(200) }), aTicket(2));
    tickets.conflicts.add(ticketId(1));
    await pass();
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(2)]);
    expect(logger.warnings.map((line) => line.event)).toEqual(['automation_time_rule_conflict']);
    await pass();
    expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(2), ticketId(1)]);
  });

  describe('«sin repetirse» (§4): the tickets a rule by time already applied to', () => {
    const noteRule = { trigger: { type: 'TIME', after: { amount: 48, unit: 'HOURS' }, status: { category: 'WAITING_CUSTOMER', statusId: null } }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] } as const;
    const waiting = (n: number, overrides: Partial<AutomationTicketFacts> = {}) => aTicket(n, { statusCategory: 'WAITING_CUSTOMER', ...overrides });

    it('remembers the application with the instant the ticket entered its status, in the unit of work of its changes', async () => {
      const [ruleId] = await given(noteRule);
      tickets.add(waiting(1));
      await pass();
      expect(applications.all()).toEqual([{ id: expect.any(String), ruleId, productId: PRODUCT, ticketId: ticketId(1), statusEnteredAt: hoursAgo(100), appliedAt: NOW }]);
    });

    it('does not apply it again while the ticket stays in that status, though its condition still holds: the author need not negate it', async () => {
      await given(noteRule);
      tickets.add(waiting(1));
      await pass();
      clock.advance({ minutes: 60 });
      await pass();
      clock.advance({ minutes: -60 });
      expect(changed()).toHaveLength(1);
      expect(runs.all()).toHaveLength(1);
    });

    it('applies it again once the ticket entered its status anew (a reopening restarts the time)', async () => {
      await given(noteRule);
      tickets.add(waiting(1));
      await pass();
      tickets.add(waiting(1, { statusEnteredAt: hoursAgo(60) }));
      await pass();
      expect(changed()).toHaveLength(2);
    });

    it('applies it again once the application was forgotten (its condition stopped holding and holds again)', async () => {
      const [ruleId] = await given(noteRule);
      tickets.add(waiting(1));
      await pass();
      await applications.forget(ruleId as string, ticketId(1), hoursAgo(100));
      await pass();
      expect(changed()).toHaveLength(2);
    });

    it('passes by the remembered tickets without counting them toward the cap, and takes the next ones', async () => {
      await given(noteRule);
      tickets.add(waiting(1, { statusEnteredAt: hoursAgo(300) }), waiting(2, { statusEnteredAt: hoursAgo(200) }), waiting(3, { statusEnteredAt: hoursAgo(100) }));
      await pass({ perRule: 1, page: 1 });
      await pass({ perRule: 1, page: 1 });
      await pass({ perRule: 1, page: 1 });
      expect(changed().map(([, ticket]) => ticket)).toEqual([ticketId(1), ticketId(2), ticketId(3)]);
    });

    it('remembers nothing of an application another writer won', async () => {
      await given(noteRule);
      tickets.add(waiting(1));
      tickets.conflicts.add(ticketId(1));
      await pass();
      expect(applications.all()).toEqual([]);
    });
  });
});
