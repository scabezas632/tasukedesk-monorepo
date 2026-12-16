import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { FakeAutomationTicketDirectory } from '../../../../test/fakes/fake-automation-ticket.directory.js';
import { InMemoryAutomationRuleRunLog, InMemoryAutomationTimeRuleApplications } from '../../../../test/fakes/in-memory-automation-runs.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { ProductConfigurationPolicy } from '../../../shared/kernel/product-configuration.policy.js';
import { ProductMemberReadPolicy } from '../../../shared/kernel/product-member-read.policy.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { AutomationRuleOrderRepository } from '../../domain/automation-rule.repository.js';
import {
  AutomationRuleAgentUnavailableError,
  AutomationRuleAliasUnavailableError,
  AutomationRuleCustomFieldUnavailableError,
  AutomationRuleNotFoundError,
  AutomationRuleOrderMismatchError,
  AutomationRuleQuickReplyUnavailableError,
  AutomationRuleStatusUnavailableError,
  AutomationRuleTagUnavailableError,
  AutomationRuleTeamUnavailableError,
  AutomationRuleTopicUnavailableError,
  InvalidAutomationRuleError,
} from '../../domain/automation-rule.errors.js';
import { AUTOMATION_RULE_CREATED, AUTOMATION_RULE_DELETED, AUTOMATION_RULE_DISABLED, AUTOMATION_RULE_ENABLED, AUTOMATION_RULE_UPDATED } from '../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';
import {
  CreateAutomationRule,
  DeleteAutomationRule,
  DisableAutomationRule,
  EnableAutomationRule,
  GetAutomationRule,
  ListAutomationRuleLabels,
  ListAutomationRuleRuns,
  ListAutomationRules,
  ReorderAutomationRules,
  UpdateAutomationRule,
} from '../automation-rule-administration.js';
import type { AutomationRuleAdministrationDeps } from '../automation-rule-administration.js';
import type { AutomationAgentDirectory } from '../ports/automation-agent.directory.js';
import type { AutomationCustomField, AutomationProductDirectory } from '../ports/automation-product.directory.js';
import type { AutomationQuickReplyDirectory } from '../ports/automation-quick-reply.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const ARCHIVED_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const WAITING = '00000000-0000-7000-8000-0000000000c4';
const ARCHIVED_STATUS = '00000000-0000-7000-8000-0000000000c5';
const FOREIGN_STATUS = '00000000-0000-7000-8000-0000000000c6';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const FOREIGN_TEAM = '00000000-0000-7000-8000-0000000000b2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const OUTSIDER = '00000000-0000-7000-8000-0000000000e3';
const READER = '00000000-0000-7000-8000-0000000000e4'; // a VIEWER of the product (ADR-0121): never assigned, notified or looked for by a rule
const QUICK_REPLY = '00000000-0000-7000-8000-0000000000f1';
const TEAM_REPLY = '00000000-0000-7000-8000-0000000000f2';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const TAG = '00000000-0000-7000-8000-0000000000a1';
const ARCHIVED_TAG = '00000000-0000-7000-8000-0000000000a2';
const FOREIGN_TAG = '00000000-0000-7000-8000-0000000000a3';
const TICKET_A = '00000000-0000-7000-8000-0000000000d1';
const ALIAS = '00000000-0000-7000-8000-0000000000a7';
const FOREIGN_ALIAS = '00000000-0000-7000-8000-0000000000a8';
const TICKET_B = '00000000-0000-7000-8000-0000000000d2';

/** ADR-0118 §13: the custom field catalog of the product, as the test sets it. */
const PROJECT = '00000000-0000-7000-8000-00000000f101';
const HOST_PROJECT = '00000000-0000-7000-8000-00000000f102';
const URGENT = '00000000-0000-7000-8000-00000000f103';
const SEATS = '00000000-0000-7000-8000-00000000f104';
const MODULES = '00000000-0000-7000-8000-00000000f105';
const NOTES = '00000000-0000-7000-8000-00000000f106';
const PLAN = '00000000-0000-7000-8000-00000000f107';
const APP_VERSION = '00000000-0000-7000-8000-00000000f108';
const OLD_PROJECT = '00000000-0000-7000-8000-00000000f109';
const FOREIGN_FIELD = '00000000-0000-7000-8000-00000000f10a';
const PHOTO = '00000000-0000-7000-8000-00000000f10b';
const field = (fieldId: string, key: string, type: AutomationCustomField['type'], extra: Partial<AutomationCustomField> = {}): AutomationCustomField => ({
  fieldId,
  key,
  type,
  fill: 'MANUAL',
  trust: null,
  visibleToCustomer: true,
  archived: false,
  optionValues: null,
  ...extra,
});
const CATALOG: readonly AutomationCustomField[] = [
  field(PROJECT, 'project', 'SELECT', { optionValues: ['obra-1', 'obra-2'] }),
  field(HOST_PROJECT, 'hostProject', 'SELECT', { fill: 'SUGGESTED' }),
  field(URGENT, 'urgent', 'CHECKBOX', { visibleToCustomer: false }),
  field(SEATS, 'seats', 'NUMBER'),
  field(MODULES, 'modules', 'MULTI_SELECT', { optionValues: ['planos', 'costos'] }),
  field(NOTES, 'notes', 'TEXT'),
  field(PLAN, 'plan', 'SELECT', { fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false, optionValues: ['pro', 'free'] }),
  field(APP_VERSION, 'appVersion', 'SELECT', { fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false, optionValues: ['4.2'] }),
  field(OLD_PROJECT, 'oldProject', 'SELECT', { archived: true, optionValues: ['obra-9'] }),
  field(PHOTO, 'photo', 'FILE'),
];

/** The configuration of the products as the test sets it. */
class FakeProducts implements AutomationProductDirectory {
  readonly topics = new Map<string, { productId: string; active: boolean }>([
    [TOPIC, { productId: PRODUCT, active: true }],
    [ARCHIVED_TOPIC, { productId: PRODUCT, active: false }],
  ]);
  readonly statuses = new Map<string, { productId: string; category: StatusCategory; active: boolean }>([
    [SOLVED, { productId: PRODUCT, category: 'SOLVED', active: true }],
    [WAITING, { productId: PRODUCT, category: 'WAITING_CUSTOMER', active: true }],
    [ARCHIVED_STATUS, { productId: PRODUCT, category: 'OPEN', active: false }],
    [FOREIGN_STATUS, { productId: OTHER_PRODUCT, category: 'OPEN', active: true }],
  ]);
  readonly teams = new Map<string, string>([
    [HELP_DESK, PRODUCT],
    [FOREIGN_TEAM, OTHER_PRODUCT],
  ]);
  readonly tags = new Map<string, { productId: string; active: boolean }>([
    [TAG, { productId: PRODUCT, active: true }],
    [ARCHIVED_TAG, { productId: PRODUCT, active: false }],
    [FOREIGN_TAG, { productId: OTHER_PRODUCT, active: true }],
  ]);

  /** ADR-0116 §14: each alias of the organization's groups and the product it points at. */
  readonly aliases = new Map<string, string>([
    [ALIAS, PRODUCT],
    [FOREIGN_ALIAS, OTHER_PRODUCT],
  ]);

  productExists(productId: string): Promise<boolean> {
    return Promise.resolve([PRODUCT, OTHER_PRODUCT].includes(productId));
  }

  customFieldsOf(productId: string): Promise<readonly AutomationCustomField[]> {
    return Promise.resolve(productId === PRODUCT ? CATALOG : productId === OTHER_PRODUCT ? [field(FOREIGN_FIELD, 'foreign', 'SELECT')] : []);
  }

  topicOf(productId: string, topicId: string): Promise<Option<{ readonly active: boolean }>> {
    const topic = this.topics.get(topicId);
    return Promise.resolve(topic?.productId === productId ? Some({ active: topic.active }) : None);
  }

  /** Saving a rule never asks whether its status action works (ADR-0144 §4). */
  flowOf(): Promise<never> {
    return Promise.reject(new Error('the flow is not read here'));
  }

  statusOf(productId: string, statusId: string): Promise<Option<{ readonly category: StatusCategory; readonly active: boolean }>> {
    const status = this.statuses.get(statusId);
    return Promise.resolve(status?.productId === productId ? Some({ category: status.category, active: status.active }) : None);
  }

  isTeamOf(productId: string, teamId: string): Promise<boolean> {
    return Promise.resolve(this.teams.get(teamId) === productId);
  }

  tagOf(productId: string, tagId: string): Promise<Option<{ readonly active: boolean }>> {
    const tag = this.tags.get(tagId);
    return Promise.resolve(tag?.productId === productId ? Some({ active: tag.active }) : None);
  }

  isAliasOf(productId: string, aliasId: string): Promise<boolean> {
    const answer = this.aliases.get(aliasId) === productId;
    const write = this.afterAliasCheck;
    this.afterAliasCheck = undefined;
    write?.();
    return Promise.resolve(answer);
  }

  /** Another admin's write that lands right after the next alias check answers, as a concurrent `RemoveGroupAlias` would. */
  afterAliasCheck: (() => void) | undefined;
  /** How many of the next holds meet a concurrent write on a group (a `ConcurrencyError`), and every hold asked for. */
  holdConflicts = 0;
  readonly held: Array<{ productId: string; aliasIds: readonly string[] }> = [];

  holdAliases(productId: string, aliasIds: readonly string[]): Promise<Result<boolean, ConcurrencyError>> {
    this.held.push({ productId, aliasIds: [...aliasIds] });
    if (this.holdConflicts > 0) {
      this.holdConflicts -= 1;
      return Promise.resolve(Err(new ConcurrencyError('ProductGroup', 'group')));
    }
    return Promise.resolve(Ok(aliasIds.every((aliasId) => this.aliases.get(aliasId) === productId)));
  }
}

class FakeAgents implements AutomationAgentDirectory {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    if (agentId === READER && productId === PRODUCT) return Promise.resolve(Some('VIEWER'));
    return Promise.resolve([ADA, GRACE].includes(agentId) && productId === PRODUCT ? Some('AGENT') : None);
  }
}

class FakeQuickReplies implements AutomationQuickReplyDirectory {
  isProductReplyOf(productId: string, quickReplyId: string): Promise<boolean> {
    return Promise.resolve(productId === PRODUCT && quickReplyId === QUICK_REPLY);
  }

  productReplyTextOf(productId: string, quickReplyId: string): Promise<Option<string>> {
    return Promise.resolve(productId === PRODUCT && quickReplyId === QUICK_REPLY ? Some('Hola') : None);
  }
}

const agent = (role: ProductRole | null, productId = PRODUCT, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [HELP_DESK],
});
const admin = agent('PRODUCT_ADMIN');

const definition = (overrides: Partial<AutomationRuleDefinition> = {}): AutomationRuleDefinition => ({
  name: 'Urgentes',
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  ...overrides,
});

describe('automation rule administration (ADR-0085 §7: the PRODUCT_ADMIN of the product)', () => {
  let rules: InMemoryAutomationRuleRepository;
  let orders: InMemoryAutomationRuleOrderRepository;
  let deps: AutomationRuleAdministrationDeps;
  let runs: InMemoryAutomationRuleRunLog;
  let create: CreateAutomationRule;
  let applications: InMemoryAutomationTimeRuleApplications;

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    orders = new InMemoryAutomationRuleOrderRepository();
    applications = new InMemoryAutomationTimeRuleApplications();
    deps = {
      applications,
      rules,
      orders,
      products: new FakeProducts(),
      agents: new FakeAgents(),
      quickReplies: new FakeQuickReplies(),
      policy: new ProductConfigurationPolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-24T12:00:00.000Z')), new FakeIdGenerator()),
    };
    runs = new InMemoryAutomationRuleRunLog();
    create = new CreateAutomationRule(deps);
  });
  const created = async (overrides: Partial<AutomationRuleDefinition> = {}, enabled = true): Promise<string> =>
    expectOk(await create.execute({ actor: admin, productId: PRODUCT, enabled, rule: definition(overrides) })).ruleId;
  const nothingWritten = (): void => {
    expect(rules.outbox).toEqual([]);
    expect(orders.outbox).toEqual([]);
  };
  const list = async () => expectOk(await new ListAutomationRules({ ...deps, runs }).execute({ actor: admin, productId: PRODUCT }));

  describe('who manages the rules', () => {
    it.each<[string, ActorRef]>([
      ['a SUPERVISOR of the product', agent('SUPERVISOR')],
      ['an AGENT of the product', agent('AGENT')],
      ['the PRODUCT_ADMIN of another product', agent('PRODUCT_ADMIN', OTHER_PRODUCT)],
      ['the tenant admin without a role in the product', agent(null, PRODUCT, true)],
      ['an automation of the product (it never configures rules)', { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: UNKNOWN }],
      ['the contact of a ticket', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: GRACE, productId: PRODUCT, companyScope: false }],
      ['an API key of the product', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: UNKNOWN, scopes: ['tickets:create'] }],
    ])('refuses %s every operation, reads included, writing nothing', async (_, actor) => {
      const ruleId = await created();
      rules.outbox.length = 0;
      const command = { actor, productId: PRODUCT };
      expectErr(await create.execute({ ...command, enabled: true, rule: definition() }), ProductAdministrationNotAllowedError);
      expectErr(await new ListAutomationRules({ ...deps, runs }).execute(command), ProductAdministrationNotAllowedError);
      expectErr(await new GetAutomationRule(deps).execute({ ...command, ruleId }), ProductAdministrationNotAllowedError);
      expectErr(await new UpdateAutomationRule(deps).execute({ ...command, ruleId, expectedVersion: 1, rule: definition() }), ProductAdministrationNotAllowedError);
      expectErr(await new DisableAutomationRule(deps).execute({ ...command, ruleId }), ProductAdministrationNotAllowedError);
      expectErr(await new EnableAutomationRule(deps).execute({ ...command, ruleId }), ProductAdministrationNotAllowedError);
      expectErr(await new DeleteAutomationRule(deps).execute({ ...command, ruleId }), ProductAdministrationNotAllowedError);
      expectErr(await new ReorderAutomationRules(deps).execute({ ...command, ruleIds: [ruleId], expectedVersion: 1 }), ProductAdministrationNotAllowedError);
      expectErr(await new ListAutomationRuleRuns({ ...deps, runs: new InMemoryAutomationRuleRunLog(), tickets: new FakeAutomationTicketDirectory() }).execute({ ...command, ruleId }), ProductAdministrationNotAllowedError);
      nothingWritten();
    });
  });

  // ADR-0030: a role naming a product the organization does not have (forged, or of another organization) finds nothing: a 404, and nothing is written.
  it('does not find a product the organization does not have, for any operation', async () => {
    const ghost = '00000000-0000-7000-8000-0000000000ac';
    const actor = agent('PRODUCT_ADMIN', ghost);
    const command = { actor, productId: ghost };
    expectErr(await create.execute({ ...command, enabled: true, rule: definition() }), ProductNotFoundError);
    expectErr(await new ListAutomationRules({ ...deps, runs }).execute(command), ProductNotFoundError);
    expectErr(await new GetAutomationRule(deps).execute({ ...command, ruleId: UNKNOWN }), ProductNotFoundError);
    expectErr(await new UpdateAutomationRule(deps).execute({ ...command, ruleId: UNKNOWN, expectedVersion: 1, rule: definition() }), ProductNotFoundError);
    expectErr(await new EnableAutomationRule(deps).execute({ ...command, ruleId: UNKNOWN }), ProductNotFoundError);
    expectErr(await new DisableAutomationRule(deps).execute({ ...command, ruleId: UNKNOWN }), ProductNotFoundError);
    expectErr(await new DeleteAutomationRule(deps).execute({ ...command, ruleId: UNKNOWN }), ProductNotFoundError);
    expectErr(await new ReorderAutomationRules(deps).execute({ ...command, ruleIds: [], expectedVersion: 0 }), ProductNotFoundError);
    expectErr(await new ListAutomationRuleLabels(deps.rules, deps.products, new ProductMemberReadPolicy()).execute({ actor: agent('AGENT', ghost), productId: ghost }), ProductNotFoundError);
    nothingWritten();
  });

  describe('CreateAutomationRule', () => {
    it('stores the rule of the product, last in its list, and answers its id and version', async () => {
      const first = await created();
      const { ruleId, version } = expectOk(await create.execute({ actor: admin, productId: PRODUCT.toUpperCase(), enabled: false, rule: definition({ name: 'Segunda' }) }));
      expect(version).toBe(1);
      expect((await rules.findById(ruleId)).unwrap().toSnapshot()).toMatchObject({ productId: PRODUCT, name: 'Segunda', enabled: false, version: 1 });
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([first, ruleId]);
      expect(rules.outbox.map((event) => [event.type, event.actor])).toEqual([
        [AUTOMATION_RULE_CREATED, { type: 'AGENT', id: ADA }],
        [AUTOMATION_RULE_CREATED, { type: 'AGENT', id: ADA }],
      ]);
    });

    it('refuses a rule that breaks its own shape, writing nothing', async () => {
      expect(expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: definition({ actions: [] }) }), InvalidAutomationRuleError).field).toBe('actions');
      nothingWritten();
    });

    it('tries again when another rule of the product was created at the same time', async () => {
      let conflicts = 1;
      const racing: AutomationRuleOrderRepository = {
        findByProduct: (productId) => orders.findByProduct(productId),
        save: (order) => (conflicts-- > 0 ? Promise.resolve(Err(new ConcurrencyError('AutomationRuleOrder', order.id))) : orders.save(order)),
      };
      const { ruleId } = expectOk(await new CreateAutomationRule({ ...deps, orders: racing }).execute({ actor: admin, productId: PRODUCT, enabled: true, rule: definition() }));
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([ruleId]);
      expect(rules.outbox).toHaveLength(1);
    });

    // Every reference is checked against THE product, with a code of its own (422), and nothing is written.
    it.each<[string, Partial<AutomationRuleDefinition>, abstract new (...args: never[]) => DomainError, string]>([
      ['a topic of no product', { conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: UNKNOWN }], any: [] } }, AutomationRuleTopicUnavailableError, 'conditions'],
      ['an archived topic to set (a condition may still name it)', { actions: [{ type: 'SET_TOPIC', topicId: ARCHIVED_TOPIC }] }, AutomationRuleTopicUnavailableError, 'actions'],
      ['a status of no product', { conditions: { all: [], any: [{ field: 'STATUS', operator: 'IS', value: UNKNOWN }] } }, AutomationRuleStatusUnavailableError, 'conditions'],
      ['a status of another category than the time rule names', { trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: WAITING } } }, AutomationRuleStatusUnavailableError, 'trigger'],
      // ADR-0144 §4: an action sets only an ACTIVE status of the rule's product; a condition may still name an archived one.
      ['an archived status to set', { actions: [{ type: 'SET_STATUS', statusId: ARCHIVED_STATUS }] }, AutomationRuleStatusUnavailableError, 'actions'],
      ['a status of another product to set', { actions: [{ type: 'SET_STATUS', statusId: FOREIGN_STATUS }] }, AutomationRuleStatusUnavailableError, 'actions'],
      ['a status of no product to set', { actions: [{ type: 'SET_STATUS', statusId: UNKNOWN }] }, AutomationRuleStatusUnavailableError, 'actions'],
      ['an assignee to set who is not an active agent of the product', { actions: [{ type: 'SET_ASSIGNEE', agentId: OUTSIDER }] }, AutomationRuleAgentUnavailableError, 'actions'],
      ['an assignee to look for who is not an agent of the product', { conditions: { all: [{ field: 'ASSIGNEE', operator: 'IS', value: OUTSIDER }], any: [] } }, AutomationRuleAgentUnavailableError, 'conditions'],
      ['an agent to notify who is not an agent of the product', { actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA, OUTSIDER] }, text: 'x' }] }, AutomationRuleAgentUnavailableError, 'actions'],
      // ADR-0121 §4: a VIEWER is no assignee, so no rule sets it, looks for it as one or names it among the agents it notifies
      ['a VIEWER of the product as the assignee to set', { actions: [{ type: 'SET_ASSIGNEE', agentId: READER }] }, AutomationRuleAgentUnavailableError, 'actions'],
      ['a VIEWER of the product as the assignee to look for', { conditions: { all: [{ field: 'ASSIGNEE', operator: 'IS', value: READER }], any: [] } }, AutomationRuleAgentUnavailableError, 'conditions'],
      ['a VIEWER of the product as an agent to notify', { actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA, READER] }, text: 'x' }] }, AutomationRuleAgentUnavailableError, 'actions'],
      ['a team of another product to notify', { actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: FOREIGN_TEAM }, text: 'x' }] }, AutomationRuleTeamUnavailableError, 'actions'],
      ['an owner team of another product', { conditions: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: FOREIGN_TEAM }], any: [] } }, AutomationRuleTeamUnavailableError, 'conditions'],
      // ADR-0149 §2: «Equipo de la derivación», a team of the rule's product like the owner team.
      ['an escalation team of another product', { trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [], any: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: FOREIGN_TEAM }] } }, AutomationRuleTeamUnavailableError, 'conditions'],
      // ADR-0151 §2: «Producto de la solicitud», a product of the organization other than the rule's own: 422 INVALID_AUTOMATION_RULE on conditions.
      ['a request product that is not a product of the organization', { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: UNKNOWN }], any: [] } }, InvalidAutomationRuleError, 'conditions'],
      ['the rule\'s own product as the request product', { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [], any: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: PRODUCT }] } }, InvalidAutomationRuleError, 'conditions'],
      ['the rule\'s own product, in upper case, as the request product', { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: PRODUCT.toUpperCase() }], any: [] } }, InvalidAutomationRuleError, 'conditions'],
      // ADR-0085 §3: only a PRODUCT quick reply of the product, not archived: a team's or a personal one is not the product's to put in a note.
      ['a quick reply that is not a product reply of the product', { actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: TEAM_REPLY } }] }, AutomationRuleQuickReplyUnavailableError, 'actions'],
      // ADR-0091 §5: a tag of the rule's product's catalog; an action only an active one, a condition an archived one too (a ticket or a company may keep it).
      ['a ticket tag of another product to look for', { conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: FOREIGN_TAG }], any: [] } }, AutomationRuleTagUnavailableError, 'conditions'],
      ['a company tag of no product to look for', { conditions: { all: [], any: [{ field: 'COMPANY_TAG', operator: 'IS_NOT', value: UNKNOWN }] } }, AutomationRuleTagUnavailableError, 'conditions'],
      ['an archived tag to add', { actions: [{ type: 'ADD_TICKET_TAG', tagId: ARCHIVED_TAG }] }, AutomationRuleTagUnavailableError, 'actions'],
      ['an archived tag to remove', { actions: [{ type: 'REMOVE_TICKET_TAG', tagId: ARCHIVED_TAG }] }, AutomationRuleTagUnavailableError, 'actions'],
      ['a tag of another product to add', { actions: [{ type: 'ADD_TICKET_TAG', tagId: FOREIGN_TAG }] }, AutomationRuleTagUnavailableError, 'actions'],
      // ADR-0116 §14: only an alias that points at the rule's product, in any of its groups.
      ['an alias that points at another product', { conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: FOREIGN_ALIAS }], any: [] } }, AutomationRuleAliasUnavailableError, 'conditions'],
      ['an alias of no group', { conditions: { all: [], any: [{ field: 'ALIAS', operator: 'IS_NOT', value: UNKNOWN }] } }, AutomationRuleAliasUnavailableError, 'conditions'],
    ])('refuses %s, writing nothing', async (_, overrides, errorClass, field) => {
      const error = expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: definition(overrides) }), errorClass);
      expect(error.problemField?.field).toBe(field);
      nothingWritten();
    });

    it('takes a product of the organization other than its own as the product of an internal request (ADR-0151 §2)', async () => {
      const rule = definition({ trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT }], any: [] } });
      const { ruleId } = expectOk(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule }));
      expect((await rules.findById(ruleId)).unwrap().conditions.all).toEqual([{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT }]);
    });

    // ADR-0154 §3-§4: the state is a code of the trigger, not an id of the organization: nothing is looked up, and the rule is kept as it came.
    it('takes the trigger of an origin ticket ended and a condition on the state it ended in (ADR-0154 §4)', async () => {
      const rule = definition({ trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] } });
      const { ruleId } = expectOk(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule }));
      expect((await rules.findById(ruleId)).unwrap().conditions.all).toEqual([{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }]);
    });

    it('refuses the state of the origin on another trigger, and a customer notice on «Termina el ticket de origen», writing nothing (ADR-0154 §4, §5)', async () => {
      const onOther = definition({ conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] } });
      expect(expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: onOther }), InvalidAutomationRuleError).field).toBe('conditions');
      const notice = definition({ trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' }] });
      expect(expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: notice }), InvalidAutomationRuleError).field).toBe('actions');
      nothingWritten();
    });

    it('takes an active status to set, and an archived one to look for (ADR-0144 §4)', async () => {
      const rule = definition({ conditions: { all: [{ field: 'STATUS', operator: 'IS', value: ARCHIVED_STATUS }], any: [] }, actions: [{ type: 'SET_STATUS', statusId: WAITING }] });
      expectOk(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule }));
    });

    it('takes every reference the product has: an archived topic, an archived tag and any status in a condition, an active tag to add, a matching status in a time rule, its agents, teams and replies', async () => {
      expectOk(
        await create.execute({
          actor: admin,
          productId: PRODUCT,
          enabled: true,
          rule: definition({
            trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: SOLVED } },
            conditions: {
              all: [{ field: 'TOPIC', operator: 'IS_NOT', value: ARCHIVED_TOPIC }, { field: 'ASSIGNEE', operator: 'IS', value: GRACE }, { field: 'OWNER_TEAM', operator: 'IS', value: HELP_DESK }],
              any: [
                { field: 'STATUS', operator: 'IS', value: WAITING },
                { field: 'COMPANY', operator: 'IS', value: UNKNOWN },
                { field: 'TICKET_TAG', operator: 'IS_NOT', value: ARCHIVED_TAG },
                { field: 'COMPANY_TAG', operator: 'IS', value: TAG },
                { field: 'ALIAS', operator: 'IS', value: ALIAS },
              ],
            },
            actions: [
              { type: 'SET_ASSIGNEE', agentId: ADA },
              { type: 'ADD_TICKET_TAG', tagId: TAG },
              { type: 'SET_TOPIC', topicId: TOPIC },
              { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: QUICK_REPLY } },
              { type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: HELP_DESK }, text: 'x' },
            ],
          }),
        }),
      );
    });
  });

  describe('custom field conditions (ADR-0118 §13)', () => {
    const on = (fieldId: string, operator: 'IS' | 'IS_NOT' | 'CONTAINS' | 'GT' | 'LT', value: string | number | boolean): Partial<AutomationRuleDefinition> => ({
      conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId, operator, value }], any: [] },
    });

    it.each<[string, Partial<AutomationRuleDefinition>]>([
      ['a static select is one of its options', on(PROJECT, 'IS', 'obra-1')],
      ['a static select is not one of its options', on(PROJECT, 'IS_NOT', 'obra-2')],
      ['a host select is any value (its options come from the token)', on(HOST_PROJECT, 'IS', 'cualquiera')],
      ['a checkbox is checked', on(URGENT, 'IS', true)],
      ['a checkbox is not checked', on(URGENT, 'IS_NOT', true)],
      ['a number is', on(SEATS, 'IS', 3)],
      ['a number greater than', on(SEATS, 'GT', 3)],
      ['a number less than', on(SEATS, 'LT', 3.5)],
      ['a multi-select contains one of its options', on(MODULES, 'CONTAINS', 'costos')],
      ['a context field signed in the token', on(PLAN, 'IS', 'pro')],
      ['an archived field (a ticket may still keep its value; the rule simply never matches)', on(OLD_PROJECT, 'IS', 'obra-9')],
    ])('takes %s', async (_, overrides) => {
      await created(overrides);
    });

    it.each<[string, Partial<AutomationRuleDefinition>, abstract new (...args: never[]) => DomainError]>([
      ['a field of no catalog', on(UNKNOWN, 'IS', 'x'), AutomationRuleCustomFieldUnavailableError],
      ['a field of another product', on(FOREIGN_FIELD, 'IS', 'x'), AutomationRuleCustomFieldUnavailableError],
      ['a context field the page reports (unsigned: it never decides, ADR-0118 §8)', on(APP_VERSION, 'IS', '4.2'), AutomationRuleCustomFieldUnavailableError],
      ['a text field (no operator compares it)', on(NOTES, 'IS', 'x'), AutomationRuleCustomFieldUnavailableError],
      ['a file field (ADR-0143 §11: its value is not a closed value)', on(PHOTO, 'IS', 'x'), AutomationRuleCustomFieldUnavailableError],
      ['a file field contained', on(PHOTO, 'CONTAINS', 'x'), AutomationRuleCustomFieldUnavailableError],
      ['a select greater than', on(PROJECT, 'GT', 1), InvalidAutomationRuleError],
      ['a select that contains', on(PROJECT, 'CONTAINS', 'obra-1'), InvalidAutomationRuleError],
      ['a static select is a value that is not one of its options', on(PROJECT, 'IS', 'obra-3'), InvalidAutomationRuleError],
      ['a checkbox is a text', on(URGENT, 'IS', 'true'), InvalidAutomationRuleError],
      ['a number is not (not an operator of a number)', on(SEATS, 'IS_NOT', 3), InvalidAutomationRuleError],
      ['a number is a text', on(SEATS, 'IS', '3'), InvalidAutomationRuleError],
      ['a multi-select is', on(MODULES, 'IS', 'planos'), InvalidAutomationRuleError],
      ['a multi-select contains a value that is not one of its options', on(MODULES, 'CONTAINS', 'obras'), InvalidAutomationRuleError],
    ])('refuses %s, in the conditions, writing nothing', async (_, overrides, errorClass) => {
      const error = expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: definition(overrides) }), errorClass);
      expect(error.problemField?.field).toBe('conditions');
      nothingWritten();
    });

    it('checks an edit the same way', async () => {
      const ruleId = await created();
      const update = new UpdateAutomationRule(deps);
      expectErr(await update.execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition(on(APP_VERSION, 'IS', '4.2')) }), AutomationRuleCustomFieldUnavailableError);
      expectOk(await update.execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition(on(PLAN, 'IS_NOT', 'free')) }));
    });
  });

  describe('custom field placeholders (ADR-0118 §13, golden rule 1)', () => {
    const notice = (template: string): Partial<AutomationRuleDefinition> => ({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template }] });
    const note = (text: string): Partial<AutomationRuleDefinition> => ({ actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text } }] });

    it.each<[string, Partial<AutomationRuleDefinition>]>([
      ['a customer notice with a field the customer sees', notice('Obra {{ticket.fields.project}}, puestos {{ticket.fields.seats}}')],
      ['a note with a field the customer does not see', note('Urgente: {{ticket.fields.urgent}}')],
      ['a note with a context field signed in the token', note('Plan {{ticket.fields.plan}}')],
      ['a note with a text field and an archived one', note('{{ticket.fields.notes}} {{ticket.fields.oldProject}}')],
    ])('takes %s', async (_, overrides) => {
      await created(overrides);
    });

    it.each<[string, Partial<AutomationRuleDefinition>]>([
      ['a customer notice with a field the customer does not see', notice('Urgente: {{ticket.fields.urgent}}')],
      ['a customer notice with a context field (the customer never sees one)', notice('Plan {{ticket.fields.plan}}')],
      ['a customer notice with a key of no field', notice('{{ticket.fields.ghost}}')],
      ['a note with a context field the page reports', note('Versión {{ticket.fields.appVersion}}')],
      ['a note with a key of no field', note('{{ticket.fields.ghost}}')],
      ['a customer notice with a file field (ADR-0143 §11: never a placeholder)', notice('Foto {{ticket.fields.photo}}')],
      ['a note with a file field', note('Foto {{ticket.fields.photo}}')],
      ['a note with the key of another product\'s field', note('{{ticket.fields.foreign}}')],
    ])('refuses %s as an unknown field of the actions, writing nothing', async (_, overrides) => {
      const error = expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: definition(overrides) }), InvalidAutomationRuleError);
      expect([error.field, error.reason]).toEqual(['actions', 'UNKNOWN_FIELD']);
      nothingWritten();
    });
  });

  describe('a rule on an alias removed meanwhile (ADR-0116 §14: a write skew with RemoveGroupAlias)', () => {
    const onAlias = definition({ conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ALIAS }], any: [] } });
    const products = (): FakeProducts => deps.products as FakeProducts;
    const removeAliasAfterCheck = (): void => {
      products().afterAliasCheck = () => products().aliases.delete(ALIAS);
    };

    it('holds the aliases a new rule names in its unit of work, and refuses with 422 when one was removed after the check', async () => {
      removeAliasAfterCheck();
      const refused = expectErr(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: onAlias }), AutomationRuleAliasUnavailableError);
      expect(refused.part).toBe('conditions');
      expect(products().held).toEqual([{ productId: PRODUCT, aliasIds: [ALIAS] }]);
      nothingWritten();
      expect(await rules.listByProduct(PRODUCT)).toEqual([]);
    });

    it('retries a new rule whose hold met a concurrent write on a group, and creates it once the alias is held', async () => {
      products().holdConflicts = 1;
      expectOk(await create.execute({ actor: admin, productId: PRODUCT, enabled: true, rule: onAlias }));
      expect(products().held).toHaveLength(2);
      expect(await rules.listByProduct(PRODUCT)).toHaveLength(1);
    });

    it('refuses with 422 an edit naming an alias removed after the check, and leaves the rule as it was', async () => {
      const ruleId = await created();
      rules.outbox.length = 0;
      removeAliasAfterCheck();
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: onAlias }), AutomationRuleAliasUnavailableError);
      expect((await rules.findById(ruleId)).unwrap().conditions).toEqual(definition().conditions);
      expect(rules.outbox).toEqual([]);
    });

    it('answers the conflict of an edit whose hold met a concurrent write on a group', async () => {
      const ruleId = await created();
      products().holdConflicts = 1;
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: onAlias }), ConcurrencyError);
      expect((await rules.findById(ruleId)).unwrap().version).toBe(1);
    });

    it('holds nothing for a rule that names no alias', async () => {
      await created();
      expect(products().held).toEqual([]);
    });
  });

  describe('ListAutomationRules and GetAutomationRule', () => {
    it('lists nothing, at version 0, for a product without rules', async () => {
      expect(await list()).toEqual({ items: [], version: 0 });
    });

    it('lists the rules in the order they apply, each with its position, and the version of the order', async () => {
      const first = await created({ name: 'Primera' });
      const second = await created({ name: 'Segunda' }, false);
      const listed = await list();
      expect(listed.version).toBe(2);
      expect(listed.items.map((rule) => [rule.id, rule.name, rule.position, rule.enabled, rule.version])).toEqual([
        [first, 'Primera', 0, true, 1],
        [second, 'Segunda', 1, false, 1],
      ]);
    });

    it('reads one rule of the product, and does not find it through another product', async () => {
      const ruleId = await created();
      expect(expectOk(await new GetAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: ruleId.toUpperCase() }))).toMatchObject({ id: ruleId, position: 0, conditions: definition().conditions });
      const otherAdmin: ActorRef = { ...admin, memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] } as ActorRef;
      expectErr(await new GetAutomationRule(deps).execute({ actor: otherAdmin, productId: OTHER_PRODUCT, ruleId }), AutomationRuleNotFoundError);
      expectErr(await new GetAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: UNKNOWN }), AutomationRuleNotFoundError);
      expectErr(await new GetAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: 'not-an-id' }), AutomationRuleNotFoundError);
    });
  });

  describe('ListAutomationRuleLabels (§5: names for activity and the thread)', () => {
    it('lists id and name for every rule of the product for any member, not only admins', async () => {
      const first = await created({ name: 'Primera' });
      const second = await created({ name: 'Segunda' }, false);
      const labels = expectOk(await new ListAutomationRuleLabels(deps.rules, deps.products, new ProductMemberReadPolicy()).execute({ actor: agent('AGENT'), productId: PRODUCT }));
      expect(labels.items.map((row) => [row.id, row.name])).toEqual([[first, 'Primera'], [second, 'Segunda']]);
    });

    it('keeps naming a rule after it is deleted, next to the live ones', async () => {
      const first = await created({ name: 'Primera' });
      const second = await created({ name: 'Segunda' });
      expectOk(await new DeleteAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: second }));
      const labels = expectOk(await new ListAutomationRuleLabels(deps.rules, deps.products, new ProductMemberReadPolicy()).execute({ actor: agent('AGENT'), productId: PRODUCT }));
      expect(labels.items.map((row) => [row.id, row.name])).toEqual([[first, 'Primera'], [second, 'Segunda']]);
    });

    it('refuses agents with no role in the product', async () => {
      await created();
      const outsider = agent('AGENT', OTHER_PRODUCT);
      expectErr(await new ListAutomationRuleLabels(deps.rules, deps.products, new ProductMemberReadPolicy()).execute({ actor: outsider, productId: PRODUCT }), ProductAdministrationNotAllowedError);
    });
  });

  describe('ListAutomationRuleRuns (§7: the history of a rule)', () => {
    const TICKET = '00000000-0000-7000-8000-0000000000a1';
    const runOf = (n: number, ruleId: string) => ({
      id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
      ruleId,
      productId: PRODUCT,
      ticketId: TICKET,
      event: 'TICKET_CREATED' as const,
      triggerEventId: `00000000-0000-7000-8000-${String(n + 500).padStart(12, '0')}`,
      ranAt: new Date('2026-10-24T12:00:00.000Z'),
      actions: [{ type: 'SET_PRIORITY' as const, outcome: 'DONE' as const }],
    });

    it('pages the runs of a rule of the product, newest first, with a cursor to the next page', async () => {
      const ruleId = await created();
      const tickets = new FakeAutomationTicketDirectory([{ id: TICKET, number: 'IBU-7', subject: 'No puedo entrar', productId: PRODUCT }]);
      const runs = new InMemoryAutomationRuleRunLog();
      for (const n of [1, 2, 3]) await runs.record(runOf(n, ruleId));
      const history = new ListAutomationRuleRuns({ ...deps, runs, tickets });
      const first = expectOk(await history.execute({ actor: admin, productId: PRODUCT, ruleId, limit: 2 }));
      expect(first.items.map((run) => run.id)).toEqual([runOf(3, ruleId).id, runOf(2, ruleId).id]);
      expect(first.nextCursor).not.toBeNull();
      const second = expectOk(await history.execute({ actor: admin, productId: PRODUCT, ruleId, limit: 2, cursor: first.nextCursor as string }));
      expect(second).toEqual({ items: [{ ...runOf(1, ruleId), ticket: { number: 'IBU-7', subject: 'No puedo entrar' } }], nextCursor: null });
      expect(tickets.asked).toEqual([{ actor: admin, ticketIds: [TICKET] }, { actor: admin, ticketIds: [TICKET] }]); // each ticket of a page once
    });

    // ADR-0148 §2: the ticket is named as its reader sees it now; the run stays, with its id only.
    it('does not name a ticket the admin does not read, or one that is gone', async () => {
      const ruleId = await created();
      const runs = new InMemoryAutomationRuleRunLog();
      await runs.record(runOf(1, ruleId));
      const tickets = new FakeAutomationTicketDirectory();
      expect(expectOk(await new ListAutomationRuleRuns({ ...deps, runs, tickets }).execute({ actor: admin, productId: PRODUCT, ruleId })).items).toEqual([{ ...runOf(1, ruleId), ticket: null }]);
    });

    it('finds no rule of another product, and refuses a cursor that cannot exist naming the field only', async () => {
      const ruleId = await created();
      const history = new ListAutomationRuleRuns({ ...deps, runs: new InMemoryAutomationRuleRunLog(), tickets: new FakeAutomationTicketDirectory() });
      expectErr(await history.execute({ actor: agent('PRODUCT_ADMIN', OTHER_PRODUCT), productId: OTHER_PRODUCT, ruleId }), AutomationRuleNotFoundError);
      expect(expectErr(await history.execute({ actor: admin, productId: PRODUCT, ruleId, cursor: '!!' }), InvalidListQueryError).field).toBe('cursor');
    });
  });

  // ADR-0148 §3: «la última vez que se aplicó», in the list only.
  describe('when each rule last applied', () => {
    const ranAt = (day: number): Date => new Date(Date.UTC(2026, 9, day, 12));
    const recordRun = (n: number, ruleId: string, day: number): Promise<void> =>
      runs.record({ id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`, ruleId, productId: PRODUCT, ticketId: TICKET_A, event: 'TICKET_CREATED', triggerEventId: `00000000-0000-7000-8000-${String(n + 500).padStart(12, '0')}`, ranAt: ranAt(day), actions: [] });

    it('is the instant of its newest run, and none for a rule without runs', async () => {
      const [first, second] = [await created({ name: 'Una' }), await created({ name: 'Dos' })];
      await recordRun(1, first, 20);
      await recordRun(2, first, 22);
      expect((await list()).items.map((rule) => [rule.id, rule.lastRanAt])).toEqual([[first, ranAt(22)], [second, null]]);
    });
  });

  describe('UpdateAutomationRule', () => {
    it('replaces the definition at the version the admin saw and answers the next one', async () => {
      const ruleId = await created();
      const { version } = expectOk(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition({ name: 'Otra', stopProcessing: true }) }));
      expect(version).toBe(2);
      expect((await rules.findById(ruleId)).unwrap().toSnapshot()).toMatchObject({ name: 'Otra', stopProcessing: true, version: 2 });
      expect(rules.outbox.map((event) => event.type)).toEqual([AUTOMATION_RULE_CREATED, AUTOMATION_RULE_UPDATED]);
    });

    it('refuses a stale version (409), changing nothing', async () => {
      const ruleId = await created();
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 3, rule: definition({ name: 'Otra' }) }), ConcurrencyError);
      expect((await rules.findById(ruleId)).unwrap().toSnapshot()).toMatchObject({ name: 'Urgentes', version: 1 });
    });

    it('checks the references of the new definition, and does not find a rule of another product', async () => {
      const ruleId = await created();
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition({ actions: [{ type: 'SET_TOPIC', topicId: UNKNOWN }] }) }), AutomationRuleTopicUnavailableError);
      const otherAdmin: ActorRef = { ...admin, memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] } as ActorRef;
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: otherAdmin, productId: OTHER_PRODUCT, ruleId, expectedVersion: 1, rule: definition() }), AutomationRuleNotFoundError);
      expect(rules.outbox.map((event) => event.type)).toEqual([AUTOMATION_RULE_CREATED]);
    });
  });

  describe('UpdateAutomationRule of a rule by time: what it remembered (§4, decision of 2026-10-25)', () => {
    const byTime = { trigger: { type: 'TIME', after: { amount: 48, unit: 'HOURS' }, status: { category: 'WAITING_CUSTOMER', statusId: null } } } as const;
    const remembered = async (ruleId: string) => (await applications.appliedTo(ruleId, [TICKET_A, TICKET_B])).size;
    const rememberFor = async (ruleId: string) => {
      for (const ticketId of [TICKET_A, TICKET_B]) await applications.remember({ id: ticketId, ruleId, productId: PRODUCT, ticketId, statusEnteredAt: new Date('2026-10-20T00:00:00.000Z'), appliedAt: new Date('2026-10-24T00:00:00.000Z') });
    };
    const update = (ruleId: string, overrides: Partial<AutomationRuleDefinition>) =>
      new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition({ ...byTime, ...overrides }) });

    it.each<[string, Partial<AutomationRuleDefinition>]>([
      ['its threshold', { trigger: { ...byTime.trigger, after: { amount: 72, unit: 'HOURS' } } }],
      ['its status', { trigger: { ...byTime.trigger, status: null } }],
      ['its conditions', { conditions: { all: [], any: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }] } }],
      ['its trigger, into a rule by event', { trigger: { type: 'EVENT', event: 'TICKET_CREATED' } }],
    ])('forgets the tickets it applied to when the admin edits %s, so it applies again to the tickets that meet it', async (_, overrides) => {
      const ruleId = await created(byTime);
      await rememberFor(ruleId);
      expectOk(await update(ruleId, overrides));
      expect(await remembered(ruleId)).toBe(0);
    });

    it('forgets nothing when the admin edits only its name, its actions or «no seguir», nor on an edit refused', async () => {
      const ruleId = await created(byTime);
      await rememberFor(ruleId);
      expectOk(await update(ruleId, { name: 'Otra', actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: true }));
      expectErr(await new UpdateAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId, expectedVersion: 1, rule: definition({ ...byTime, conditions: { all: [], any: [] } }) }), ConcurrencyError);
      expect(await remembered(ruleId)).toBe(2);
    });
  });

  describe('EnableAutomationRule and DisableAutomationRule', () => {
    it('turns a rule off and on, idempotently, keeping its place', async () => {
      const ruleId = await created();
      await created({ name: 'Segunda' });
      expectOk(await new DisableAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId }));
      expectOk(await new DisableAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId }));
      expect((await list()).items.map((rule) => [rule.position, rule.enabled])).toEqual([
        [0, false],
        [1, true],
      ]);
      expectOk(await new EnableAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId }));
      expectOk(await new EnableAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId }));
      expect(rules.outbox.map((event) => event.type).slice(2)).toEqual([AUTOMATION_RULE_DISABLED, AUTOMATION_RULE_ENABLED]);
    });

    it('does not find a rule that is not there', async () => {
      expectErr(await new EnableAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: UNKNOWN }), AutomationRuleNotFoundError);
    });
  });

  describe('DeleteAutomationRule', () => {
    it('deletes the rule and takes it out of the order, the others keeping theirs', async () => {
      const first = await created();
      const second = await created({ name: 'Segunda' });
      const third = await created({ name: 'Tercera' });
      expectOk(await new DeleteAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: second }));
      expect((await rules.findById(second)).isNone()).toBe(true);
      expect((await list()).items.map((rule) => [rule.id, rule.position])).toEqual([
        [first, 0],
        [third, 1],
      ]);
      expect(rules.outbox.at(-1)?.type).toBe(AUTOMATION_RULE_DELETED);
      expectErr(await new DeleteAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: second }), AutomationRuleNotFoundError);
    });

    it('forgets the tickets a deleted rule by time applied to, in the same unit of work, and leaves those of the other rules (§4)', async () => {
      const byTime = { trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null } } as const;
      const deleted = await created(byTime);
      const kept = await created({ ...byTime, name: 'Segunda' });
      for (const ruleId of [deleted, kept]) await applications.remember({ id: ruleId, ruleId, productId: PRODUCT, ticketId: TICKET_A, statusEnteredAt: new Date('2026-10-20T00:00:00.000Z'), appliedAt: new Date('2026-10-24T00:00:00.000Z') });
      expectOk(await new DeleteAutomationRule(deps).execute({ actor: admin, productId: PRODUCT, ruleId: deleted }));
      expect((await applications.ofTicket(TICKET_A)).map((application) => application.ruleId)).toEqual([kept]);
    });
  });

  describe('ReorderAutomationRules', () => {
    it('takes the whole new order at the version the admin saw and answers the next one', async () => {
      const [a, b, c] = [await created({ name: 'A' }), await created({ name: 'B' }), await created({ name: 'C' })];
      const { version } = expectOk(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [c, a, b], expectedVersion: 3 }));
      expect(version).toBe(4);
      expect((await list()).items.map((rule) => rule.id)).toEqual([c, a, b]);
    });

    it('takes the ids of the new order in any letter case', async () => {
      const [a, b] = [await created({ name: 'A' }), await created({ name: 'B' })];
      expectOk(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [b.toUpperCase(), a.toUpperCase()], expectedVersion: 2 }));
      expect((await list()).items.map((rule) => rule.id)).toEqual([b, a]);
      expect((await orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([b, a]);
    });

    it('refuses a stale order (409): a rule was created or the list reordered since', async () => {
      const [a, b] = [await created({ name: 'A' }), await created({ name: 'B' })];
      expectErr(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [b, a], expectedVersion: 1 }), ConcurrencyError);
      expect((await list()).items.map((rule) => rule.id)).toEqual([a, b]);
    });

    it('refuses a list that is not every rule of the product once (422)', async () => {
      const [a, b] = [await created({ name: 'A' }), await created({ name: 'B' })];
      expectErr(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [b], expectedVersion: 2 }), AutomationRuleOrderMismatchError);
      expectErr(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [b, a, UNKNOWN], expectedVersion: 2 }), AutomationRuleOrderMismatchError);
    });

    it('takes an empty order for a product without rules', async () => {
      expect(expectOk(await new ReorderAutomationRules(deps).execute({ actor: admin, productId: PRODUCT, ruleIds: [], expectedVersion: 0 })).version).toBe(0);
      expect(await orders.findByProduct(PRODUCT)).toEqual(None);
    });
  });
});
