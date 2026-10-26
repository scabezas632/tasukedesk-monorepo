import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryAutomationTimeRuleApplications } from '../../../../test/fakes/in-memory-automation-runs.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AutomationTicketFacts } from '../../domain/automation-conditions.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';
import type { AutomationTicketGateway } from '../ports/automation-ticket.gateway.js';
import { RearmTimeRules } from '../rearm-time-rules.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c4';
const ADMIN = '00000000-0000-7000-8000-0000000000e9';
const ENTERED = new Date('2026-10-20T12:00:00.000Z');

const waitingHigh: AutomationTicketFacts = {
  ticketId: TICKET,
  productId: PRODUCT,
  channel: 'EMAIL',
  origin: 'NEW',
  topicId: null,
  priority: 'HIGH',
  assigneeId: null,
  ownerTeamId: TEAM,
  companyId: null,
  statusId: STATUS,
  statusCategory: 'WAITING_CUSTOMER',
  sla: { FIRST_RESPONSE: null, RESOLUTION: null },
  statusEnteredAt: ENTERED,
};

/** «Esperando al cliente hace más de 48 horas», only for HIGH tickets. */
const highWaiting: AutomationRuleDefinition = {
  name: 'Altas esperando',
  trigger: { type: 'TIME', after: { amount: 48, unit: 'HOURS' }, status: { category: 'WAITING_CUSTOMER', statusId: null } },
  conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] },
  actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Llamar al cliente' } }],
  stopProcessing: false,
};

describe('RearmTimeRules (ADR-0085 §4: a change of the ticket that makes a rule by time stop holding re-arms it)', () => {
  const clock = new FakeClock(new Date('2026-10-25T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  let rules: InMemoryAutomationRuleRepository;
  let applications: InMemoryAutomationTimeRuleApplications;
  let facts: AutomationTicketFacts | undefined;
  let ruleId: string;

  const tickets: Pick<AutomationTicketGateway, 'factsOf'> = { factsOf: (): Promise<Option<AutomationTicketFacts>> => Promise.resolve(facts === undefined ? None : Some({ ...facts })) };
  const rearm = () => new RearmTimeRules({ rules, tickets, applications }).execute({ ticketId: TICKET });
  const remembered = async (): Promise<string[]> => (await applications.ofTicket(TICKET)).map((application) => application.ruleId);

  beforeEach(async () => {
    rules = new InMemoryAutomationRuleRepository();
    applications = new InMemoryAutomationTimeRuleApplications();
    facts = { ...waitingHigh };
    const ctx = contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } });
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, ...highWaiting }, ctx));
    expectOk(await rules.save(rule));
    ruleId = rule.id;
    await applications.remember({ id: '00000000-0000-7000-8000-0000000000f1', ruleId, productId: PRODUCT, ticketId: TICKET, statusEnteredAt: ENTERED, appliedAt: clock.now() });
  });

  it('keeps the application while the ticket still is as the rule asks: a change of another field', async () => {
    facts = { ...waitingHigh, assigneeId: TEAM };
    await rearm();
    expect(await remembered()).toEqual([ruleId]);
  });

  it.each<[string, () => AutomationTicketFacts | undefined]>([
    ['a condition stops holding (the priority went down)', () => ({ ...waitingHigh, priority: 'NORMAL' })],
    ['the ticket left the status the rule names', () => ({ ...waitingHigh, statusCategory: 'OPEN', statusEnteredAt: clock.now() })],
    ['the ticket entered its status anew (it came back to the same one)', () => ({ ...waitingHigh, statusEnteredAt: clock.now() })],
    ['the ticket was closed', () => ({ ...waitingHigh, statusCategory: 'CLOSED', statusEnteredAt: clock.now() })],
    ['the ticket left the product\'s work (discarded, gone)', () => undefined],
  ])('forgets it, so the rule applies again once it holds again, when %s', async (_, next) => {
    facts = next();
    await rearm();
    expect(await remembered()).toEqual([]);
  });

  it('forgets the application of a rule that no longer exists or is no longer by time, and keeps one of a disabled rule', async () => {
    const rule = (await rules.findById(ruleId)).unwrap();
    rule.disable(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    expectOk(await rules.save(rule));
    await rearm();
    expect(await remembered()).toEqual([ruleId]);

    const edited = (await rules.findById(ruleId)).unwrap();
    expectOk(edited.update({ ...highWaiting, trigger: { type: 'EVENT', event: 'STATUS_CHANGED' } }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await rules.save(edited));
    await rearm();
    expect(await remembered()).toEqual([]);
  });

  it('keeps the application the hourly check remembered for the new stay while a late change of the ticket still read the old one', async () => {
    const later = new Date('2026-10-23T12:00:00.000Z');
    facts = { ...waitingHigh, statusEnteredAt: later };
    const stale = await applications.ofTicket(TICKET);
    // the hourly check applies the rule again for the new stay between the read of the change and its forget
    await applications.remember({ id: '00000000-0000-7000-8000-0000000000f2', ruleId, productId: PRODUCT, ticketId: TICKET, statusEnteredAt: later, appliedAt: clock.now() });
    const racing = Object.assign(Object.create(applications) as InMemoryAutomationTimeRuleApplications, { ofTicket: () => Promise.resolve(stale) });
    await new RearmTimeRules({ rules, tickets, applications: racing }).execute({ ticketId: TICKET });
    expect(await applications.appliedTo(ruleId, [TICKET])).toEqual(new Map([[TICKET, later]]));
  });

  it('does nothing for a ticket no rule by time applied to', async () => {
    await applications.forget(ruleId, TICKET, ENTERED);
    facts = undefined;
    await expect(rearm()).resolves.toBeUndefined();
  });
});
