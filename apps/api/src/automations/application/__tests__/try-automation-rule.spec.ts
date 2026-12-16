import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAutomationTicketDirectory } from '../../../../test/fakes/fake-automation-ticket.directory.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationTicketTally } from '../../../../test/fakes/in-memory-automation-runs.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductConfigurationPolicy } from '../../../shared/kernel/product-configuration.policy.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AutomationTicketFacts } from '../../domain/automation-conditions.js';
import { AutomationTrialTicketNotFoundError, InvalidAutomationRuleError } from '../../domain/automation-rule.errors.js';
import { AUTOMATION_TICKET_CHANGE_LIMIT } from '../../domain/automation-rule-run.js';
import type { AutomationActionOutcome } from '../../domain/automation-rule-run.js';
import type { AutomationAgentNoticeCommand } from '../ports/automation-agent.notifier.js';
import type { AutomationCustomerNoticeCommand, AutomationTicketChangeCommand, AutomationTicketGateway, AutomationTimeCandidate } from '../ports/automation-ticket.gateway.js';
import { TryAutomationRule } from '../try-automation-rule.js';
import type { AutomationRuleDraft } from '../try-automation-rule.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const GHOST = '00000000-0000-7000-8000-0000000000ac';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const FOREIGN_TICKET = '00000000-0000-7000-8000-0000000000a2';
const DISCARDED = '00000000-0000-7000-8000-0000000000a3';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADMIN = '00000000-0000-7000-8000-0000000000e9';
const NOW = new Date('2026-12-14T12:00:00.000Z');
const HOUR_MS = 3_600_000;

const agent = (role: 'PRODUCT_ADMIN' | 'SUPERVISOR', productId = PRODUCT): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
const admin = agent('PRODUCT_ADMIN');

const factsOfTicket: AutomationTicketFacts = {
  ticketId: TICKET,
  productId: PRODUCT,
  channel: 'EMAIL',
  origin: 'NEW',
  topicId: TOPIC,
  priority: 'NORMAL',
  assigneeId: null,
  ownerTeamId: TEAM,
  companyId: null,
  statusId: STATUS,
  statusCategory: 'OPEN',
  sla: { FIRST_RESPONSE: null, RESOLUTION: null },
  statusEnteredAt: new Date(NOW.getTime() - 5 * HOUR_MS),
  tagIds: [],
  companyTagIds: [],
  aliasId: null,
  customerRequiredFields: 'COMPLETE',
  customFields: [],
};

/** Ticketing as one trial has it: what a change does stays in this object. */
class TrialTickets implements AutomationTicketGateway {
  readonly changes: AutomationTicketChangeCommand[] = [];
  readonly notices: AutomationCustomerNoticeCommand[] = [];
  private facts = factsOfTicket;

  factsOf(ticketId: string): Promise<Option<AutomationTicketFacts>> {
    return Promise.resolve(ticketId === TICKET ? Some({ ...this.facts }) : None);
  }

  ticketsInStatusBefore(): Promise<readonly AutomationTimeCandidate[]> {
    throw new Error('a trial walks no tickets');
  }

  change(command: AutomationTicketChangeCommand): Promise<AutomationActionOutcome> {
    this.changes.push(command);
    if (command.change.type !== 'SET_PRIORITY') return Promise.resolve({ outcome: 'REFUSED', code: 'TOPIC_NOT_AVAILABLE' });
    this.facts = { ...this.facts, priority: command.change.priority };
    return Promise.resolve({ outcome: 'DONE' });
  }

  noticeCustomer(command: AutomationCustomerNoticeCommand): Promise<AutomationActionOutcome> {
    this.notices.push(command);
    return Promise.resolve({ outcome: 'REFUSED', code: 'NOT_EMAIL' });
  }
}

const draft = (overrides: Partial<AutomationRuleDraft> = {}): AutomationRuleDraft => ({
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
  ...overrides,
});

describe('TryAutomationRule (ADR-0148 §4: what a rule would do to a ticket, without doing it)', () => {
  let opened: TrialTickets[];
  let drafts: unknown[];
  let told: AutomationAgentNoticeCommand[];
  let tally: InMemoryAutomationTicketTally;
  let fromRequest: boolean;
  let trial: TryAutomationRule;

  const run = (rule: Partial<AutomationRuleDraft> = {}, overrides: { actor?: ActorRef; productId?: string; ticketNumber?: string; escalationTeamId?: string; internalRequestProductId?: string; originState?: 'SOLVED' | 'CLOSED' | 'DISCARDED' } = {}) =>
    trial.execute({ actor: admin, productId: PRODUCT, ticketNumber: 'IBU-7', rule: draft(rule), ...overrides });

  beforeEach(() => {
    opened = [];
    drafts = [];
    told = [];
    fromRequest = true;
    tally = new InMemoryAutomationTicketTally();
    trial = new TryAutomationRule({
      policy: new ProductConfigurationPolicy(),
      products: { productExists: (id) => Promise.resolve(id !== GHOST) },
      tickets: new FakeAutomationTicketDirectory([
        { id: TICKET, number: 'IBU-7', subject: 'No puedo entrar', productId: PRODUCT },
        { id: FOREIGN_TICKET, number: 'OTR-1', subject: 'Ajeno', productId: OTHER_PRODUCT },
        { id: DISCARDED, number: 'IBU-8', subject: 'Spam', productId: PRODUCT },
      ]),
      trials: {
        isInternalRequest: (ticketId) => Promise.resolve(ticketId === TICKET && fromRequest),
        open: (tried) => {
          drafts.push(tried);
          const tickets = new TrialTickets();
          opened.push(tickets);
          return tickets;
        },
      },
      agents: { notify: (command) => (told.push(command), Promise.resolve({ outcome: 'DONE' })) },
      quickReplies: { isProductReplyOf: () => Promise.resolve(false), productReplyTextOf: () => Promise.resolve(None) },
      tally,
      contexts: new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()),
    });
  });

  it('answers the ticket, that the rule applies, and what each action would do', async () => {
    expect(expectOk(await run({ conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }], any: [] } }))).toEqual({
      ticket: { id: TICKET, number: 'IBU-7', subject: 'No puedo entrar' },
      applies: true,
      time: null,
      conditions: { all: [{ holds: true, actual: 'EMAIL' }], any: [] },
      actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }],
    });
  });

  it('says which condition fails with the value of the ticket, and runs no action then', async () => {
    const result = expectOk(
      await run({
        conditions: {
          all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
          any: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }, { field: 'ASSIGNEE', operator: 'IS', value: ADMIN }],
        },
      }),
    );
    expect(result).toMatchObject({
      applies: false,
      conditions: { all: [{ holds: true, actual: 'EMAIL' }, { holds: false, actual: 'NORMAL' }], any: [{ holds: true, actual: TOPIC }, { holds: false, actual: null }] },
      actions: [],
    });
    expect(opened[0]?.changes).toEqual([]);
  });

  // ADR-0149 §4: a rule by «Se deriva a un equipo» is tried as if the ticket had just reached the team the trial names.
  it('tries «Equipo de la derivación» on the team the trial names, and holds on none without one', async () => {
    const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
    const rule: Partial<AutomationRuleDraft> = {
      trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' },
      conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
    };
    expect(expectOk(await run(rule, { escalationTeamId: TEAM }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: TEAM }], any: [] } });
    expect(expectOk(await run(rule, { escalationTeamId: OTHER_TEAM }))).toMatchObject({ applies: false, conditions: { all: [{ holds: false, actual: OTHER_TEAM }], any: [] } });
    expect(expectOk(await run(rule)).conditions.all).toEqual([{ holds: false }]);
  });

  // ADR-0151 §4: a rule by «Se abre una solicitud interna» is tried as if the ticket had just opened a request to the product the trial names.
  it('tries «Producto de la solicitud» on the product the trial names, and holds on none without one', async () => {
    const rule: Partial<AutomationRuleDraft> = {
      trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' },
      conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: GHOST }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
    };
    expect(expectOk(await run(rule, { internalRequestProductId: GHOST }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: GHOST }], any: [] } });
    expect(expectOk(await run(rule, { internalRequestProductId: OTHER_PRODUCT }))).toMatchObject({ applies: false, conditions: { all: [{ holds: false, actual: OTHER_PRODUCT }], any: [] } });
    expect(expectOk(await run(rule)).conditions.all).toEqual([{ holds: false }]);
  });

  it('ignores the product of a request on a rule that is not by «Se abre una solicitud interna»', async () => {
    const rule: Partial<AutomationRuleDraft> = { conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } };
    expect(expectOk(await run(rule, { internalRequestProductId: GHOST }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: 'NORMAL' }], any: [] } });
  });

  // ADR-0154 §6: a rule by «Termina el ticket de origen» is tried as if the origin ticket had just ended in the state the trial names.
  describe('«Estado del ticket de origen» (ADR-0154 §6)', () => {
    const rule: Partial<AutomationRuleDraft> = {
      trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' },
      conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] },
      actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
    };
    const isNot: Partial<AutomationRuleDraft> = { ...rule, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'SOLVED' }], any: [] } };

    it('tries the state on the one the trial names', async () => {
      expect(expectOk(await run(rule, { originState: 'SOLVED' }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: 'SOLVED' }], any: [] } });
      expect(expectOk(await run(rule, { originState: 'CLOSED' }))).toMatchObject({ applies: false, conditions: { all: [{ holds: false, actual: 'CLOSED' }], any: [] }, actions: [] });
      expect(expectOk(await run(isNot, { originState: 'DISCARDED' }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: 'DISCARDED' }], any: [] } });
    });

    it('holds on none without one, with «es» and with «no es»', async () => {
      expect(expectOk(await run(rule)).conditions.all).toEqual([{ holds: false }]);
      expect(expectOk(await run(isNot))).toMatchObject({ applies: false, conditions: { all: [{ holds: false }], any: [] } });
    });

    it('without the condition, applies to a ticket of a request whatever state the trial names or none', async () => {
      const bare: Partial<AutomationRuleDraft> = { ...rule, conditions: { all: [], any: [] } };
      expect(expectOk(await run(bare))).toMatchObject({ applies: true });
      expect(expectOk(await run(bare, { originState: 'CLOSED' }))).toMatchObject({ applies: true });
    });

    // «Con un ticket que no nació de una solicitud interna, la prueba indica que el disparador nunca corre sobre él.»
    it('says the trigger never runs on a ticket that was not opened by an internal request, and runs no action', async () => {
      fromRequest = false;
      const result = expectOk(await run(rule, { originState: 'SOLVED' }));
      expect(result).toMatchObject({ applies: false, reason: 'TRIGGER_NEVER_RUNS_ON_TICKET', actions: [], time: null });
      expect(opened[0]?.changes).toEqual([]);
    });

    it('does not say so for any other trigger, which runs on any ticket', async () => {
      fromRequest = false;
      const result = expectOk(await run({ conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } }));
      expect(result.applies).toBe(true);
      expect(result).not.toHaveProperty('reason');
    });

    it('ignores the state on a rule that is not by «Termina el ticket de origen»', async () => {
      const other: Partial<AutomationRuleDraft> = { conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } };
      expect(expectOk(await run(other, { originState: 'SOLVED' }))).toMatchObject({ applies: true, conditions: { all: [{ holds: true, actual: 'NORMAL' }], any: [] } });
    });

    // ADR-0154 §5: a trial refuses what a save refuses, before it opens any ticket.
    it('refuses a customer notice on it, opening no ticket', async () => {
      const withNotice: Partial<AutomationRuleDraft> = { trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{ticket.number}}' }] };
      expect(expectErr(await run(withNotice, { originState: 'SOLVED' }), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
      expect(opened).toEqual([]);
    });
  });

  it('gives no value for what the ticket does not have, such as a custom field that is gone', async () => {
    const result = expectOk(await run({ conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId: TOPIC, operator: 'IS', value: 'x' }], any: [] } }));
    expect(result.conditions.all).toEqual([{ holds: false }]);
  });

  it('answers why an action would not work, and goes on with the others', async () => {
    const result = expectOk(
      await run({ actions: [{ type: 'SET_TOPIC', topicId: TOPIC }, { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' }, { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Mirar' }] }),
    );
    expect(result.actions).toEqual([
      { type: 'SET_TOPIC', outcome: 'REFUSED', code: 'TOPIC_NOT_AVAILABLE' },
      { type: 'SEND_CUSTOMER_NOTICE', outcome: 'REFUSED', code: 'NOT_EMAIL' },
      { type: 'NOTIFY_AGENTS', outcome: 'DONE' },
    ]);
    expect(told.map((command) => command.ownerTeamId)).toEqual([TEAM]);
  });

  it('tells ticketing the notice of the rule being tried, which nobody may have saved', async () => {
    await run({ actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta: {{ticket.missingFields}}' }] });
    await run();
    expect(drafts).toEqual([{ noticeTemplate: 'Nos falta: {{ticket.missingFields}}' }, {}]);
  });

  it('opens ticketing anew for each trial, so one never sees what another did', async () => {
    await run();
    expect(expectOk(await run()).actions).toEqual([{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }]);
    expect(opened).toHaveLength(2);
  });

  it('counts nothing to the limit of automatic changes of the ticket, and says when the ticket reached it', async () => {
    await run();
    expect(await tally.changesOf(TICKET)).toBe(0);
    tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT);
    expect(expectOk(await run()).actions).toEqual([{ type: 'SET_PRIORITY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' }]);
    tally.seed(TICKET, PRODUCT, AUTOMATION_TICKET_CHANGE_LIMIT - 1); // the one that reaches it is made, and flags nothing
    expect(expectOk(await run()).actions).toMatchObject([{ outcome: 'DONE' }]);
  });

  describe('a rule by time', () => {
    const after = (hours: number, status: { category: 'OPEN' | 'SOLVED'; statusId: string | null } | null = null) => ({ trigger: { type: 'TIME' as const, after: { amount: hours, unit: 'HOURS' as const }, status } });
    const time = { statusId: STATUS, statusCategory: 'OPEN', statusEnteredAt: factsOfTicket.statusEnteredAt };

    it('applies to a ticket in its status for longer than it asks', async () => {
      expect(expectOk(await run(after(4, { category: 'OPEN', statusId: STATUS })))).toMatchObject({ applies: true, time: { ...time, inStatus: true, longEnough: true } });
    });

    it('says whether the status or the time is what fails', async () => {
      expect(expectOk(await run(after(6)))).toMatchObject({ applies: false, time: { ...time, inStatus: true, longEnough: false }, actions: [] });
      expect(expectOk(await run(after(4, { category: 'SOLVED', statusId: null })))).toMatchObject({ applies: false, time: { ...time, inStatus: false, longEnough: true }, actions: [] });
    });
  });

  // ADR-0149 §3: a trial refuses what a save refuses, before it opens any ticket.
  it('refuses a customer notice on «Se deriva a un equipo», opening no ticket', async () => {
    const rule: Partial<AutomationRuleDraft> = { trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Lo revisa {{ticket.number}}' }] };
    expect(expectErr(await run(rule, { escalationTeamId: TEAM }), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
    expect(opened).toEqual([]);
  });

  // ADR-0151 §3: a trial refuses what a save refuses, before it opens any ticket.
  it('refuses a customer notice on «Se abre una solicitud interna», opening no ticket', async () => {
    const rule: Partial<AutomationRuleDraft> = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Lo revisa {{ticket.number}}' }] };
    expect(expectErr(await run(rule, { internalRequestProductId: GHOST }), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
    expect(opened).toEqual([]);
  });

  it('is the PRODUCT_ADMIN\'s of the product, as the rule is', async () => {
    expectErr(await run({}, { actor: agent('SUPERVISOR') }), ProductAdministrationNotAllowedError);
    expectErr(await run({}, { actor: agent('PRODUCT_ADMIN', OTHER_PRODUCT) }), ProductAdministrationNotAllowedError);
    expectErr(await run({}, { actor: agent('PRODUCT_ADMIN', GHOST), productId: GHOST }), ProductNotFoundError);
    expect(opened).toEqual([]);
  });

  it.each([['an unknown number', 'IBU-999'], ['a ticket of another product', 'OTR-1'], ['a ticket no rule looks at (discarded)', 'IBU-8']])('does not find %s', async (_, ticketNumber) => {
    const actor: ActorRef = { ...admin, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }, { productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] } as ActorRef;
    expect(expectErr(await run({}, { actor, ticketNumber }), AutomationTrialTicketNotFoundError).code).toBe('AUTOMATION_TRIAL_TICKET_NOT_FOUND');
  });

  it('refuses a rule that could not be saved, naming its part', async () => {
    expect(expectErr(await run({ actions: [] }), InvalidAutomationRuleError).field).toBe('actions');
  });
});
