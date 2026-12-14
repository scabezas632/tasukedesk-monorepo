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
const ACME = '00000000-0000-7000-8000-0000000000d1';
const GLOBEX = '00000000-0000-7000-8000-0000000000d2';
const CHURN = '00000000-0000-7000-8000-0000000000f7';
const SALES = '00000000-0000-7000-8000-0000000000f8';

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
  tagIds: [SALES],
  companyTagIds: [],
  aliasId: null,
  customFields: [], customerRequiredFields: 'COMPLETE',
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

  // ADR-0091 §5: «un cambio de etiquetas del ticket … cuenta como cambio del ticket».
  it('forgets a rule on a ticket tag once the ticket lost the tag, and keeps it while it has it', async () => {
    const rule = (await rules.findById(ruleId)).unwrap();
    expectOk(rule.update({ ...highWaiting, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: SALES }], any: [] } }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await rules.save(rule));
    await rearm();
    expect(await remembered()).toEqual([ruleId]);
    facts = { ...waitingHigh, tagIds: [] };
    await rearm();
    expect(await remembered()).toEqual([]);
  });

  // ADR-0091 §5: «un cambio de etiquetas … de su empresa cuenta como cambio del ticket»: the change names a company, never a ticket.
  describe('on a change of the tags of a company in a product', () => {
    const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
    const THIRD_TICKET = '00000000-0000-7000-8000-0000000000a3';
    let byTicket: Map<string, AutomationTicketFacts>;
    let companyRuleId: string;
    const read: string[] = [];
    const ticketsById: Pick<AutomationTicketGateway, 'factsOf'> = {
      factsOf: (ticketId): Promise<Option<AutomationTicketFacts>> => {
        read.push(ticketId);
        const found = byTicket.get(ticketId);
        return Promise.resolve(found === undefined ? None : Some({ ...found }));
      },
    };
    const rearmCompany = (companyId = ACME) => new RearmTimeRules({ rules, tickets: ticketsById, applications, pageSize: 1 }).executeForCompany({ productId: PRODUCT, companyId });
    const rememberedFor = async (ticketId: string): Promise<string[]> => (await applications.ofTicket(ticketId)).map((application) => application.ruleId).sort();
    const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

    beforeEach(async () => {
      read.length = 0;
      const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, ...highWaiting, name: 'Churn esperando', conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: CHURN }], any: [] } }, system()));
      expectOk(await rules.save(rule));
      companyRuleId = rule.id;
      byTicket = new Map([
        [TICKET, { ...waitingHigh, companyId: ACME, companyTagIds: [CHURN] }],
        [OTHER_TICKET, { ...waitingHigh, ticketId: OTHER_TICKET, companyId: ACME, companyTagIds: [CHURN] }],
        [THIRD_TICKET, { ...waitingHigh, ticketId: THIRD_TICKET, companyId: GLOBEX, companyTagIds: [] }],
      ]);
      for (const [index, ticketId] of [TICKET, OTHER_TICKET, THIRD_TICKET].entries()) {
        await applications.remember({ id: `00000000-0000-7000-8000-0000000001f${String(index)}`, ruleId: companyRuleId, productId: PRODUCT, ticketId, statusEnteredAt: ENTERED, appliedAt: clock.now() });
      }
    });

    it('forgets a rule on company tags for every ticket of the company it no longer holds on, page after page, and keeps the other rules and companies', async () => {
      byTicket.set(TICKET, { ...waitingHigh, companyId: ACME, companyTagIds: [], priority: 'NORMAL' }); // the other rule stops holding too, but does not read the company
      byTicket.set(OTHER_TICKET, { ...waitingHigh, ticketId: OTHER_TICKET, companyId: ACME, companyTagIds: [] });
      await rearmCompany(ACME.toUpperCase());
      expect(await rememberedFor(TICKET)).toEqual([ruleId]);
      expect(await rememberedFor(OTHER_TICKET)).toEqual([]);
      expect(await rememberedFor(THIRD_TICKET)).toEqual([companyRuleId]); // a ticket of another company, though its condition does not hold
    });

    it('keeps it while the company still has the tag', async () => {
      await rearmCompany();
      expect(await rememberedFor(OTHER_TICKET)).toEqual([companyRuleId]);
      expect(await rememberedFor(TICKET)).toEqual([companyRuleId, ruleId].sort());
    });

    it('reads no ticket when no rule by time of the product looks at the tags of a company', async () => {
      await applications.forgetRule(companyRuleId);
      const deleted = (await rules.findById(companyRuleId)).unwrap();
      deleted.delete(system());
      expectOk(await rules.save(deleted));
      await rearmCompany();
      expect(read).toEqual([]);
    });
  });

  it('does nothing for a ticket no rule by time applied to', async () => {
    await applications.forget(ruleId, TICKET, ENTERED);
    facts = undefined;
    await expect(rearm()).resolves.toBeUndefined();
  });
});
