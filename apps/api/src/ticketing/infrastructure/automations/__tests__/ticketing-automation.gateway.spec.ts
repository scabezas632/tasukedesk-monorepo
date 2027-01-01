import { beforeEach, describe, expect, it } from 'vitest';
import { freezeTicket } from '../../../../../test/support/frozen-data.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeProductAgentDirectory, FakeSlaTermsDirectory, FakeStatusDirectory, FakeTagDirectory, FakeTopicDirectory, FakeWorkflowDirectory, slaKeeper, slaOn } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AutomationActor, AutomationTicketChange } from '../../../../automations/application/ports/automation-ticket.gateway.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { AddInternalNote } from '../../../application/add-internal-note.js';
import { AssignTicket } from '../../../application/assign-ticket.js';
import { ChangeTicketPriority } from '../../../application/change-ticket-priority.js';
import { ChangeTicketTags } from '../../../application/change-ticket-tags.js';
import { ChangeTicketTopic } from '../../../application/change-ticket-topic.js';
import { MoveTicketToStatus } from '../../../application/move-ticket-to-status.js';
import { MoveTicketToCategory } from '../../../application/move-ticket-to-category.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { TicketSlaReadout } from '../../../application/ticket-sla-readout.js';
import { TransitionTicket } from '../../../application/transition-ticket.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import type { CustomFieldFormQuery } from '../../../application/ports/custom-field-form.directory.js';
import type { CustomFieldCatalogField, CustomFieldFormEntry } from '../../../domain/ticket-custom-fields.js';
import { TicketingAutomationGateway } from '../ticketing-automation.gateway.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const RULE = '00000000-0000-7000-8000-0000000000f9';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000f1';
const OTHER_MESSAGE = '00000000-0000-7000-8000-0000000000f2';
const CHAIN = 'automation:00000000-0000-7000-8000-0000000000a9';
const ACME = '00000000-0000-7000-8000-0000000000d1';
const CHURN = '00000000-0000-7000-8000-0000000000d7';
const SALES = '00000000-0000-7000-8000-0000000000d8';
const ARCHIVED = '00000000-0000-7000-8000-0000000000d9';
const CLOSED = '00000000-0000-7000-8000-0000000000c5';
const IN_ANALYSIS = '00000000-0000-7000-8000-0000000000c6';

const rule: AutomationActor = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('TicketingAutomationGateway (ADR-0085 §2-§3: ticketing answers and changes a ticket for a rule)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statusesOf: FakeStatusDirectory;
  let workflows: FakeWorkflowDirectory;
  let openEscalations: FakeOpenEscalationsReader;
  let dependencies: InMemoryTicketDependencyRepository;
  let scheduler: InMemoryScheduler;
  let tagDirectory: FakeTagDirectory;
  let companyTags: Map<string, readonly string[]>;
  let catalog: CustomFieldCatalogField[];
  let form: CustomFieldFormEntry[];
  let formQueries: CustomFieldFormQuery[];
  let gateway: TicketingAutomationGateway;
  let ticketId: string;
  let slaTerms: FakeSlaTermsDirectory;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 7)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    tickets.clear();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const change = (value: AutomationTicketChange, actor: AutomationActor = rule) => gateway.change({ actor, ticketId, change: value, correlationId: CHAIN });

  beforeEach(async () => {
    slaTerms = new FakeSlaTermsDirectory();
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const statuses = new FakeStatusDirectory();
    statusesOf = statuses;
    statuses.set(PRODUCT, NEW, StatusCategory.NEW);
    statuses.set(PRODUCT, OPEN, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.set(PRODUCT, CLOSED, StatusCategory.CLOSED);
    workflows = new FakeWorkflowDirectory();
    openEscalations = new FakeOpenEscalationsReader();
    // ADR-0110 §3: a workflow may close a ticket directly, along an edge that asks nothing of who moves.
    workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: OPEN, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    workflows.add({ productId: PRODUCT, version: 1, from: SOLVED, to: CLOSED, toCategory: StatusCategory.CLOSED, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    // Decision 3a (2026-10-24): an edge that asks who moves refuses an automation.
    workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [TEAM] } });
    const agents = new FakeProductAgentDirectory();
    agents.add(PRODUCT, LINUS, 'AGENT');
    const topics = new FakeTopicDirectory();
    const access = new TicketAccessPolicy();
    const uow = new InMemoryUnitOfWork();
    const sla = slaKeeper();
    dependencies = new InMemoryTicketDependencyRepository();
    const transition = new TransitionTicket(tickets, workflows, openEscalations, access, uow, contexts, sla, dependencies);
    tagDirectory = new FakeTagDirectory();
    tagDirectory.allow(PRODUCT, CHURN);
    tagDirectory.allow(PRODUCT, SALES);
    companyTags = new Map();
    catalog = [];
    form = [];
    formQueries = [];
    gateway = new TicketingAutomationGateway({
      customFields: {
        catalogOf: (productId) => Promise.resolve(productId === PRODUCT ? catalog : []),
        formOf: (query) => {
          formQueries.push(query);
          return Promise.resolve({ fields: query.productId === PRODUCT ? form : [] });
        },
      },
      customerLanguageOf: () => Promise.resolve('es'),
      changeTags: new ChangeTicketTags(tickets, tagDirectory, access, uow, contexts),
      tags: tagDirectory,
      companyTags: { tagsOf: (productId, companyId) => Promise.resolve(companyTags.get(`${productId}|${companyId}`) ?? []) },
      tickets,
      sla: new TicketSlaReadout(slaTerms, clock),
      assign: new AssignTicket(tickets, statuses, agents, access, uow, contexts),
      changePriority: new ChangeTicketPriority(tickets, statuses, access, uow, contexts, sla),
      changeTopic: new ChangeTicketTopic(tickets, statuses, topics, access, uow, contexts),
      moveToCategory: new MoveTicketToCategory({ tickets, statuses, workflows, access, transition }),
      moveToStatus: new MoveTicketToStatus({ tickets, access, transition }),
      addNote: new AddInternalNote(tickets, messages, statuses, access, uow, contexts),
      productNameOf: (productId) => Promise.resolve(productId === PRODUCT ? 'Portal' : ''),
      access,
      scheduler,
      clock,
    });
    ticketId = await store();
  });

  it('has no facts of a ticket whose data are frozen: no rule runs on it, by event, by time nor as a trial (ADR-0191 §5)', async () => {
    await freezeTicket(tickets, ticketId);
    expect((await gateway.factsOf(ticketId)).isNone()).toBe(true);
  });

  it('answers the facts of a product ticket: ids and closed sets, the status by id and category', async () => {
    expect((await gateway.factsOf(ticketId.toUpperCase())).unwrap()).toEqual({
      ticketId,
      productId: PRODUCT,
      channel: 'EMAIL',
      origin: 'NEW',
      topicId: null,
      priority: 'NORMAL',
      assigneeId: null,
      ownerTeamId: TEAM,
      companyId: null,
      statusId: NEW,
      statusCategory: 'NEW',
      sla: { FIRST_RESPONSE: null, RESOLUTION: null },
      statusEnteredAt: clock.now(),
      tagIds: [],
      companyTagIds: [],
      aliasId: null,
      customFields: [],
      customerRequiredFields: 'COMPLETE',
    });
  });

  // ADR-0135 §3, §4: a ticket that does not measure the first response carries no first-response key in its facts (a condition on it never holds, not even
  // `IS_NOT`); a ticket with no SLA at all keeps `null` (no standing, ADR-0085); the resolution is read as before.
  it.each([
    ['without it', { firstResponse: null, firstResponseSuspended: false }],
    ['with it suspended', { firstResponse: undefined, firstResponseSuspended: true }],
    ['with both clocks', { firstResponse: undefined, firstResponseSuspended: false }],
  ])('leaves the first-response standing out of the facts of a ticket %s, and answers the resolution standing as it is', async (name, mode) => {
    slaTerms.configure(PRODUCT, slaOn());
    const running = (minutes: number) => ({ targetMinutes: minutes, elapsedMinutes: 0, state: 'RUNNING' as const, since: clock.now(), dueAt: new Date(clock.now().getTime() + minutes * 60_000), breachedAt: null, metAt: null });
    ticketId = await store({ sla: { policyId: null, pausedForCustomerReply: false, firstResponse: mode.firstResponse === null ? null : running(60), resolution: running(480), noticesSent: [], suspended: false, firstResponseSuspended: mode.firstResponseSuspended } });
    const facts = (await gateway.factsOf(ticketId)).unwrap();
    expect(facts.sla.RESOLUTION, name).toBe('ON_TIME');
    if (name === 'with both clocks') expect(facts.sla.FIRST_RESPONSE, name).toBe('ON_TIME');
    else expect(facts.sla, name).not.toHaveProperty('FIRST_RESPONSE');
  });

  it('leaves the first-response standing out of the facts while the product now says it does not measure it, before the walk suspends the ticket clock', async () => {
    slaTerms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    const running = (minutes: number) => ({ targetMinutes: minutes, elapsedMinutes: 0, state: 'RUNNING' as const, since: clock.now(), dueAt: new Date(clock.now().getTime() + minutes * 60_000), breachedAt: null, metAt: null });
    ticketId = await store({ sla: { policyId: null, pausedForCustomerReply: false, firstResponse: running(60), resolution: running(480), noticesSent: [], suspended: false, firstResponseSuspended: false } });
    const facts = (await gateway.factsOf(ticketId)).unwrap();
    expect(facts.sla).not.toHaveProperty('FIRST_RESPONSE');
    expect(facts.sla.RESOLUTION).toBe('ON_TIME');
  });

  it('keeps `null` for both clocks of a ticket with no SLA at all: the product has it off (ADR-0085)', async () => {
    slaTerms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
    const running = (minutes: number) => ({ targetMinutes: minutes, elapsedMinutes: 0, state: 'RUNNING' as const, since: clock.now(), dueAt: new Date(clock.now().getTime() + minutes * 60_000), breachedAt: null, metAt: null });
    ticketId = await store({ sla: { policyId: null, pausedForCustomerReply: false, firstResponse: running(60), resolution: running(480), noticesSent: [], suspended: false, firstResponseSuspended: false } });
    expect((await gateway.factsOf(ticketId)).unwrap().sla).toEqual({ FIRST_RESPONSE: null, RESOLUTION: null });
  });

  // ADR-0118 §13: the conditions read the ticket's custom field values, typed, for the active fields of its product a condition may test.
  it('answers the custom field values a condition may test: active SELECT, CHECKBOX, NUMBER and MULTI_SELECT fields, never a PAGE context one', async () => {
    const f = (n: number): string => `00000000-0000-7000-8000-00000000f0${String(n).padStart(2, '0')}`;
    catalog = [
      { fieldId: f(1), key: 'project', type: 'SELECT', fill: 'MANUAL', archived: false },
      { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', archived: false },
      { fieldId: f(3), key: 'seats', type: 'NUMBER', fill: 'SUGGESTED', archived: false },
      { fieldId: f(4), key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', archived: false },
      { fieldId: f(5), key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', archived: false },
      { fieldId: f(6), key: 'appVersion', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', archived: false },
      { fieldId: f(7), key: 'notes', type: 'TEXT', fill: 'MANUAL', archived: false },
      { fieldId: f(8), key: 'oldProject', type: 'SELECT', fill: 'MANUAL', archived: true },
      { fieldId: f(9), key: 'empty', type: 'NUMBER', fill: 'MANUAL', archived: false },
    ];
    ticketId = await store({
      customFields: [
        { fieldId: f(1), key: 'project', fill: 'MANUAL', value: 'obra-1', label: 'Obra Las Condes' },
        { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: true },
        { fieldId: f(3), key: 'seats', type: 'NUMBER', fill: 'SUGGESTED', value: 12 },
        { fieldId: f(4), key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['planos', 'costos'], label: ['Planos', 'Costos'] },
        { fieldId: f(5), key: 'plan', type: 'SELECT', fill: 'CONTEXT', trust: 'TOKEN', value: 'pro' },
        { fieldId: f(6), key: 'appVersion', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2' },
        { fieldId: f(7), key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Llamar a Jane' },
        { fieldId: f(8), key: 'oldProject', type: 'SELECT', fill: 'MANUAL', value: 'obra-9' },
      ],
    });
    expect((await gateway.factsOf(ticketId)).unwrap().customFields).toEqual([
      { fieldId: f(1), type: 'SELECT', value: 'obra-1' },
      { fieldId: f(2), type: 'CHECKBOX', value: true },
      { fieldId: f(3), type: 'NUMBER', value: 12 },
      { fieldId: f(4), type: 'MULTI_SELECT', value: ['planos', 'costos'] },
      { fieldId: f(5), type: 'SELECT', value: 'pro' },
      { fieldId: f(9), type: 'NUMBER', value: null },
    ]);
  });

  // ADR-0145 §1: «Campos obligatorios del cliente» reads the form of the ticket's topic, with its values, and only the fields the customer is asked for.
  describe('the required fields the customer is asked for', () => {
    const [INVOICE, PROJECT_ID] = ['00000000-0000-7000-8000-00000000f101', '00000000-0000-7000-8000-00000000f102'];
    const TOPIC = '00000000-0000-7000-8000-0000000000a5';
    const invoice: CustomFieldFormEntry = { fieldId: INVOICE, key: 'invoice', type: 'TEXT', fill: 'MANUAL', rule: 'REQUIRED', visibleToCustomer: true };
    const projectId: CustomFieldFormEntry = { fieldId: PROJECT_ID, key: 'projectId', type: 'SELECT', fill: 'MANUAL', source: 'HOST', rule: 'REQUIRED', visibleToCustomer: true };
    const stateOf = async (): Promise<string> => (await gateway.factsOf(ticketId)).unwrap().customerRequiredFields;

    beforeEach(() => {
      catalog = [{ fieldId: INVOICE, key: 'invoice', type: 'TEXT', fill: 'MANUAL', archived: false }];
      form = [invoice, projectId];
    });

    it('is MISSING while one has no value, asked with the topic and the values of the ticket', async () => {
      ticketId = await store({ topicId: TOPIC, customFields: [{ fieldId: PROJECT_ID, key: 'projectId', type: 'SELECT', fill: 'MANUAL', value: 'obra-1', label: 'Obra Las Condes' }] });
      expect(await stateOf()).toBe('MISSING');
      expect(formQueries).toEqual([{ productId: PRODUCT, topicId: TOPIC, values: { projectId: 'obra-1' }, hostOptions: 'LABELLED' }]);
    });

    it('is COMPLETE once they all have one, even with a required field only the product knows still empty', async () => {
      ticketId = await store({ customFields: [{ fieldId: INVOICE, key: 'invoice', type: 'TEXT', fill: 'MANUAL', value: 'F-123' }] });
      expect(await stateOf()).toBe('COMPLETE');
    });

    it('is COMPLETE without asking for the form of a product that has no fields', async () => {
      catalog = [];
      expect(await stateOf()).toBe('COMPLETE');
      expect(formQueries).toEqual([]);
    });
  });

  // ADR-0116 §14: the alias condition reads the alias the ticket stored when it entered through a product group.
  it('answers the alias a ticket entered through', async () => {
    const [group, alias] = ['00000000-0000-7000-8000-0000000000a6', '00000000-0000-7000-8000-0000000000a7'];
    ticketId = await store({ groupId: group, aliasId: alias, aliasLabel: 'Facturación' });
    expect((await gateway.factsOf(ticketId)).unwrap().aliasId).toBe(alias);
  });

  // ADR-0091 §5: the company condition reads the tags the company has in the product NOW, never the inbox's read field of the ticket (§4).
  it('answers the tags of the ticket and the tags its company has in its product now, not the read field the inbox keeps', async () => {
    companyTags.set(`${PRODUCT}|${ACME}`, [CHURN]);
    companyTags.set(`${OTHER_PRODUCT}|${ACME}`, [SALES]);
    ticketId = await store({ contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: ACME }, tagIds: [SALES] });
    expect((await gateway.factsOf(ticketId)).unwrap()).toMatchObject({ companyId: ACME, tagIds: [SALES], companyTagIds: [CHURN] });
    companyTags.set(`${PRODUCT}|${ACME}`, [CHURN, SALES]);
    expect((await gateway.factsOf(ticketId)).unwrap().companyTagIds).toEqual([CHURN, SALES]);
  });

  it('adds and removes one tag through ChangeTicketTags, as the rule and in the chain of the automation (ADR-0091 §5)', async () => {
    expect(await change({ type: 'ADD_TICKET_TAG', tagId: CHURN })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().tagIds).toEqual([CHURN]);
    expect(tickets.outbox.map((event) => [event.type, event.actor, event.correlationId, event.payload])).toEqual([
      ['ticketing.ticket-tags-changed', { type: 'AUTOMATION', id: RULE }, CHAIN, { ticketId, productId: PRODUCT, added: [CHURN], removed: [] }],
    ]);
    expect(await change({ type: 'ADD_TICKET_TAG', tagId: CHURN })).toEqual({ outcome: 'UNCHANGED' });
    expect(await change({ type: 'REMOVE_TICKET_TAG', tagId: CHURN })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().tagIds).toEqual([]);
    expect(await change({ type: 'REMOVE_TICKET_TAG', tagId: CHURN })).toEqual({ outcome: 'UNCHANGED' });
  });

  // ADR-0091 §5: «una etiqueta archivada después hace que la acción no se pueda aplicar y se registre en el historial de la regla», to add and to remove alike.
  it('refuses with TAG_NOT_AVAILABLE a tag archived since the rule was written, to add or to remove, and a rule of another product, writing nothing', async () => {
    ticketId = await store({ tagIds: [ARCHIVED] });
    expect(await change({ type: 'ADD_TICKET_TAG', tagId: ARCHIVED })).toEqual({ outcome: 'REFUSED', code: 'TAG_NOT_AVAILABLE' });
    expect(await change({ type: 'REMOVE_TICKET_TAG', tagId: ARCHIVED })).toEqual({ outcome: 'REFUSED', code: 'TAG_NOT_AVAILABLE' });
    expect(await change({ type: 'ADD_TICKET_TAG', tagId: CHURN }, { ...rule, productId: OTHER_PRODUCT })).toEqual({ outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' });
    expect((await gateway.factsOf(ticketId)).unwrap().tagIds).toEqual([ARCHIVED]);
    expect(tickets.outbox).toEqual([]);
  });

  it('answers where the ticket came from: new, a follow-up of a closed ticket, split out of a message, moved from another product, or imported (ADR-0035, ADR-0078, ADR-0095); a reply to a ticket of an inactive product is new (ADR-0115)', async () => {
    const origins = [];
    for (const override of [
      { origin: { kind: 'FOLLOW_UP' as const, ticketId: OTHER_TICKET } },
      { origin: { kind: 'SPLIT' as const, ticketId: OTHER_TICKET, messageId: OTHER_MESSAGE } },
      { origin: { kind: 'MOVE' as const, ticketId: OTHER_TICKET } },
      { origin: { kind: 'INACTIVE_PRODUCT_REPLY' as const, ticketId: OTHER_TICKET } }, // ADR-0115 §4: a new request of the product it was classified into
      { importedFrom: 'ZENDESK' as const, externalId: 'zendesk:12345' },
    ]) {
      ticketId = await store(override);
      origins.push((await gateway.factsOf(ticketId)).unwrap().origin);
    }
    expect(origins).toEqual(['FOLLOW_UP', 'SPLIT', 'MOVED', 'NEW', 'IMPORTED']);
  });

  it('answers when the ticket entered its current status (ADR-0085 §1): the instant of its last change of status', async () => {
    const entered = new Date('2026-05-20T09:30:00.000Z');
    ticketId = await store({ statusChangedAt: entered });
    expect((await gateway.factsOf(ticketId)).unwrap().statusEnteredAt).toEqual(entered);
    expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'OPEN' })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().statusEnteredAt).toEqual(clock.now());
  });

  it('answers nothing for a ticket in triage, a discarded one or an id that is not one', async () => {
    ticketId = await store({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
    expect((await gateway.factsOf(ticketId)).isNone()).toBe(true);
    expect((await gateway.factsOf('IBU-7')).isNone()).toBe(true);
  });

  it('walks the tickets a rule by time looks at, oldest in their status first, with when each entered it (ADR-0085 §1, §4)', async () => {
    const early = new Date('2026-05-01T00:00:00.000Z');
    ticketId = await store({ statusChangedAt: early });
    const cutoff = new Date('2026-05-15T00:00:00.000Z');
    expect(await gateway.ticketsInStatusBefore({ productId: PRODUCT, enteredBefore: cutoff, status: { category: 'NEW', statusId: NEW } }, 10)).toEqual([{ ticketId, statusEnteredAt: early }]);
    expect(await gateway.ticketsInStatusBefore({ productId: PRODUCT, enteredBefore: cutoff, status: null }, 10, { ticketId, statusEnteredAt: early })).toEqual([]);
    expect(await gateway.ticketsInStatusBefore({ productId: PRODUCT, enteredBefore: cutoff, status: { category: 'SOLVED', statusId: null } }, 10)).toEqual([]);
    expect(await gateway.ticketsInStatusBefore({ productId: PRODUCT, enteredBefore: early, status: null }, 10)).toEqual([]);
  });

  it('changes the ticket through the use case, as the rule and in the chain of the automation', async () => {
    expect(await change({ type: 'SET_PRIORITY', priority: 'URGENT' })).toEqual({ outcome: 'DONE' });
    expect(tickets.outbox.map((event) => [event.type, event.actor, event.correlationId])).toEqual([['ticketing.ticket-priority-changed', { type: 'AUTOMATION', id: RULE }, CHAIN]]);
    expect(await change({ type: 'SET_PRIORITY', priority: 'URGENT' })).toEqual({ outcome: 'UNCHANGED' });
    expect(await change({ type: 'SET_ASSIGNEE', agentId: LINUS })).toEqual({ outcome: 'DONE' });
  });

  it('moves the ticket by category along an edge that asks nothing of who moves', async () => {
    expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'OPEN' })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().statusId).toBe(OPEN);
  });

  // ADR-0144 §2: the exact status, along the same edges and with the same refusals as the change by hand.
  describe('the change to an exact status (ADR-0144 §2)', () => {
    const statusNow = async (): Promise<string> => (await gateway.factsOf(ticketId)).unwrap().statusId;

    it('moves the ticket along an edge that asks nothing of who moves, as the rule and in its chain', async () => {
      expect(await change({ type: 'SET_STATUS', statusId: OPEN })).toEqual({ outcome: 'DONE' });
      expect(await statusNow()).toBe(OPEN);
      expect(tickets.outbox.map((event) => [event.type, event.actor, event.correlationId])).toEqual([['ticketing.ticket-status-changed', { type: 'AUTOMATION', id: RULE }, CHAIN]]);
    });

    it('moves the ticket where a change by category is refused for having several statuses to choose from', async () => {
      statusesOf.set(PRODUCT, IN_ANALYSIS, StatusCategory.OPEN);
      workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: IN_ANALYSIS, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
      expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'OPEN' })).toEqual({ outcome: 'REFUSED', code: 'SEVERAL_TRANSITIONS_TO_CATEGORY' });
      expect(await change({ type: 'SET_STATUS', statusId: IN_ANALYSIS })).toEqual({ outcome: 'DONE' });
      expect(await statusNow()).toBe(IN_ANALYSIS);
    });

    it('leaves a ticket already in that status unchanged, whatever the spelling of its id', async () => {
      expect(await change({ type: 'SET_STATUS', statusId: NEW.toUpperCase() })).toEqual({ outcome: 'UNCHANGED' });
      expect(tickets.outbox).toEqual([]);
    });

    it('moves between two statuses of one category: being in the category is not being in the status', async () => {
      statusesOf.set(PRODUCT, IN_ANALYSIS, StatusCategory.OPEN);
      workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: IN_ANALYSIS, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
      ticketId = await store({ state: { type: 'PRODUCT', statusId: OPEN, statusCategory: 'OPEN', workflowVersion: 1 } });
      expect(await change({ type: 'SET_STATUS', statusId: IN_ANALYSIS })).toEqual({ outcome: 'DONE' });
      expect(await statusNow()).toBe(IN_ANALYSIS);
    });

    it('refuses a status the version of the ticket does not reach, an archived one, an edge with conditions and a rule of another product', async () => {
      workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: ARCHIVED, toCategory: StatusCategory.OPEN, toArchived: true, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
      expect(await change({ type: 'SET_STATUS', statusId: IN_ANALYSIS })).toEqual({ outcome: 'REFUSED', code: 'INVALID_TRANSITION' });
      expect(await change({ type: 'SET_STATUS', statusId: ARCHIVED })).toEqual({ outcome: 'REFUSED', code: 'INVALID_TRANSITION' });
      expect(await change({ type: 'SET_STATUS', statusId: SOLVED })).toEqual({ outcome: 'REFUSED', code: 'TRANSITION_NOT_ALLOWED' });
      expect(await change({ type: 'SET_STATUS', statusId: OPEN }, { ...rule, productId: OTHER_PRODUCT })).toEqual({ outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' });
      expect(await statusNow()).toBe(NEW);
      expect(tickets.outbox).toEqual([]);
    });

    // Golden rule 6: no automation resolves a ticket with something open.
    it('refuses to resolve a ticket with an open escalation', async () => {
      workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] }, validators: ['NO_OPEN_ESCALATIONS'] });
      ticketId = await store({ state: { type: 'PRODUCT', statusId: OPEN, statusCategory: 'OPEN', workflowVersion: 1 } });
      openEscalations.open(ticketId);
      expect(await change({ type: 'SET_STATUS', statusId: SOLVED })).toEqual({ outcome: 'REFUSED', code: 'TRANSITION_VALIDATION_FAILED' });
      expect(await statusNow()).toBe(OPEN);
    });
  });

  // ADR-0110 §3: an automation confirms for nobody; the rule's history keeps the code.
  it('reports TICKET_HAS_OPEN_DEPENDENCIES for a move that would close a ticket with an open dependency, and leaves it unchanged', async () => {
    const dependent = Ticket.fromSnapshot({ ...(await tickets.findById(ticketId)).unwrap().toSnapshot(), id: OTHER_TICKET, number: 'TI-8', productId: OTHER_PRODUCT, version: 0 });
    expectOk(await tickets.save(dependent));
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' } });
    expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: ticketId, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT, openedBy: LINUS }, ctx))));
    tickets.outbox.length = 0;
    expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' })).toEqual({ outcome: 'REFUSED', code: 'TICKET_HAS_OPEN_DEPENDENCIES' });
    expect((await gateway.factsOf(ticketId)).unwrap().statusId).toBe(NEW);
    expect(tickets.outbox).toEqual([]);
  });

  // Decision of the product owner, 2026-11-13 (ADR-0110 §3): a rule that closes solved tickets is not refused by their open dependencies.
  it('closes a ticket that is already solved even with an open dependency', async () => {
    ticketId = await store({ state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'SOLVED', workflowVersion: 1 } });
    const dependent = Ticket.fromSnapshot({ ...(await tickets.findById(ticketId)).unwrap().toSnapshot(), id: OTHER_TICKET, number: 'TI-8', productId: OTHER_PRODUCT, state: { type: 'PRODUCT', statusId: OPEN, statusCategory: 'OPEN', workflowVersion: 1 }, version: 0 });
    expectOk(await tickets.save(dependent));
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' } });
    expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: ticketId, originProductId: PRODUCT, dependentTicketId: OTHER_TICKET, dependentProductId: OTHER_PRODUCT, openedBy: LINUS }, ctx))));
    expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().statusId).toBe(CLOSED);
  });

  it('reports a refusal with its code: an edge with conditions on who moves, a rule of another product', async () => {
    expect(await change({ type: 'SET_STATUS_CATEGORY', category: 'SOLVED' })).toEqual({ outcome: 'REFUSED', code: 'TRANSITION_NOT_ALLOWED' });
    expect(await change({ type: 'SET_PRIORITY', priority: 'HIGH' }, { ...rule, productId: OTHER_PRODUCT })).toEqual({ outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' });
    expect(tickets.outbox).toEqual([]);
  });

  it('leaves the note of a rule as it is written, authored by the rule', async () => {
    expect(await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'TEXT', text: 'Revisar {{ticket.number}}' } })).toEqual({ outcome: 'DONE' });
    const [note] = await messages.findByTicket(ticketId);
    expect(note?.toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: RULE }, body: 'Revisar {{ticket.number}}' });
  });

  // ADR-0118 §13: a note of a rule names the ticket's custom field values by key; a SELECT by its label, a CHECKBOX in the product's language, never a PAGE one.
  it('fills the custom field placeholders of the note with the ticket\'s values, and leaves nothing for one without a value or reported by the page', async () => {
    const f = (n: number): string => `00000000-0000-7000-8000-00000000f1${String(n).padStart(2, '0')}`;
    catalog = [
      { fieldId: f(1), key: 'project', type: 'SELECT', fill: 'MANUAL', archived: false },
      { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', archived: false },
      { fieldId: f(3), key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', archived: false },
      { fieldId: f(4), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', archived: false },
      { fieldId: f(5), key: 'seats', type: 'NUMBER', fill: 'MANUAL', archived: false },
      { fieldId: f(6), key: 'due', type: 'DATE', fill: 'MANUAL', archived: true },
    ];
    ticketId = await store({
      customFields: [
        { fieldId: f(1), key: 'project', fill: 'MANUAL', value: 'obra-1', label: 'Obra Las Condes' },
        { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: true },
        { fieldId: f(3), key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['planos', 'costos'], label: ['Planos', 'Costos'] },
        { fieldId: f(4), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2.1' },
        { fieldId: f(6), key: 'due', type: 'DATE', fill: 'MANUAL', value: '2026-12-01' },
      ],
    });
    const text = 'Obra {{ticket.fields.project}}, urgente {{ ticket.fields.urgent }}, módulos {{ticket.fields.modules}}, puestos [{{ticket.fields.seats}}], versión [{{ticket.fields.appVersion}}], fecha {{ticket.fields.due}}, {{ticket.number}}';
    expect(await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'TEXT', text } })).toEqual({ outcome: 'DONE' });
    const [note] = await messages.findByTicket(ticketId);
    expect(note?.toSnapshot().body).toBe('Obra Obra Las Condes, urgente Sí, módulos Planos, Costos, puestos [], versión [], fecha 2026-12-01, {{ticket.number}}');
  });

  it('fills the custom field placeholders of a quick reply in the note as the text of a rule does: never a PAGE one, nothing for one without a value (ADR-0118 §13)', async () => {
    const f = (n: number): string => `00000000-0000-7000-8000-00000000f1${String(n).padStart(2, '0')}`;
    catalog = [
      { fieldId: f(1), key: 'project', type: 'SELECT', fill: 'MANUAL', archived: false },
      { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', archived: false },
      { fieldId: f(4), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', archived: false },
    ];
    ticketId = await store({
      customFields: [
        { fieldId: f(1), key: 'project', fill: 'MANUAL', value: 'obra-1', label: '**Obra** Las Condes' },
        { fieldId: f(2), key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: false },
        { fieldId: f(4), key: 'appVersion', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: '4.2.1' },
      ],
    });
    const template = 'Obra {{ticket.fields.project}}, urgente {{ ticket.fields.urgent }}, versión [{{ticket.fields.appVersion}}], puestos [{{ticket.fields.seats}}]';
    expect(await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'QUICK_REPLY', template, authorName: 'Regla' } })).toEqual({ outcome: 'DONE' });
    const [note] = await messages.findByTicket(ticketId);
    expect(note?.toSnapshot().body).toBe('Obra \\*\\*Obra\\*\\* Las Condes, urgente No, versión \\[\\], puestos \\[\\]');
  });

  it('leaves the note of one action of one event once, whatever handles the event again (a redelivery or a retry)', async () => {
    const note = { type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'TEXT', text: 'Revisar' } } as const;
    expect(await change(note)).toEqual({ outcome: 'DONE' });
    expect(await change(note)).toEqual({ outcome: 'UNCHANGED' });
    expect(await messages.findByTicket(ticketId)).toHaveLength(1);
    expect(await change({ ...note, triggerEventId: '00000000-0000-7000-8000-0000000000aa' })).toEqual({ outcome: 'DONE' }); // another event: another note
    expect(await messages.findByTicket(ticketId)).toHaveLength(2);
  });

  it('keeps the notes of one rule on one event in the order of its actions, as ids of the same instant are ordered', async () => {
    for (const actionIndex of [0, 1, 2]) await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex, note: { kind: 'TEXT', text: `n${actionIndex}` } });
    const ids = (await messages.findByTicket(ticketId)).map((message) => ({ id: message.id, body: message.toSnapshot().body }));
    expect([...ids].sort((a, b) => a.id.localeCompare(b.id)).map((row) => row.body)).toEqual(['n0', 'n1', 'n2']);
  });

  it('fills a quick reply of the rule with the ticket\'s values, and the rule\'s name for the agent (ADR-0080 §4, ADR-0085 §5)', async () => {
    const template = 'Hola {{contact.firstName}}, el ticket {{ticket.number}} de {{product.name}} lo revisa {{agent.displayName}}.';
    expect(await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 1, note: { kind: 'QUICK_REPLY', template, authorName: 'Facturas al equipo' } })).toEqual({ outcome: 'DONE' });
    const [note] = await messages.findByTicket(ticketId);
    expect(note?.toSnapshot().body).toBe('Hola Jane, el ticket IBU-7 de Portal lo revisa Facturas al equipo.');
  });

  it('leaves a quick reply of the rule as an internal note in markdown, and the text typed in the rule as plain text (ADR-0087 §6)', async () => {
    const template = '**Revisar** {{ticket.number}}: ![captura](attachment:00000000-0000-7000-8000-0000000001a1) y la [guía](attachment:00000000-0000-7000-8000-0000000001a2)';
    await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'QUICK_REPLY', template, authorName: '*Facturas* [x](https://evil.example)' } });
    await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 1, note: { kind: 'TEXT', text: '**Revisar**' } });
    const [fromQuickReply, typed] = (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot()).sort((a, b) => a.id.localeCompare(b.id));
    // A rule's note carries no files: the references of the quick reply become their text.
    expect(fromQuickReply).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: RULE }, body: '**Revisar** IBU-7: captura y la guía', bodyFormat: 'MARKDOWN', attachmentIds: [] });
    expect(typed).toMatchObject({ visibility: 'INTERNAL', body: '**Revisar**', bodyFormat: 'PLAIN' });
  });

  it('writes the rule\'s name into a quick reply as literal text, never as marks or a link', async () => {
    await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'QUICK_REPLY', template: 'Lo revisa {{agent.displayName}}', authorName: '*Facturas* [x](https://evil.example)' } });
    const [note] = await messages.findByTicket(ticketId);
    expect(note?.toSnapshot().body).toBe('Lo revisa \\*Facturas\\* \\[x\\](https://evil.example)');
  });

  it('reports a note on a closed ticket as refused', async () => {
    ticketId = await store({ state: { type: 'PRODUCT', statusId: SOLVED, statusCategory: 'CLOSED', workflowVersion: 1 } });
    statusesOf.set(PRODUCT, SOLVED, StatusCategory.CLOSED);
    expect(await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 2, note: { kind: 'TEXT', text: 'x' } })).toEqual({ outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' });
  });

  it.each([
    ['nothing but an empty field', '{{agent.displayName}}'],
    ['nothing but empty fields and blanks', '{{agent.displayName}}\n\n  {{agent.displayName}}'],
    ['a line of marks around an empty field', '**{{agent.displayName}}**'],
  ])('refuses a quick reply of the rule that renders empty, %s, as any refused action, and leaves no note', async (_, template) => {
    const outcome = await change({ type: 'ADD_INTERNAL_NOTE', triggerEventId: '00000000-0000-7000-8000-0000000000a9', actionIndex: 0, note: { kind: 'QUICK_REPLY', template, authorName: '' } });

    expect(outcome).toEqual({ outcome: 'REFUSED', code: 'INVALID_MESSAGE_DATA' });
    expect(await messages.findByTicket(ticketId)).toEqual([]);
    expect(messages.outbox).toEqual([]);
  });

  it('schedules the notice of the rule to the customer through the system notice task, once per rule and event (golden rule 1)', async () => {
    const EVENT = '00000000-0000-7000-8000-0000000000a9';
    expect(await gateway.noticeCustomer({ actor: rule, ticketId, triggerEventId: EVENT, event: 'TICKET_CREATED' })).toEqual({ outcome: 'DONE' });
    expect(await gateway.noticeCustomer({ actor: rule, ticketId, triggerEventId: EVENT, event: 'TICKET_CREATED' })).toEqual({ outcome: 'DONE' });
    const tasks = scheduler.pending();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ type: 'ticketing.send-system-notice', payload: { ticketId, kind: 'AUTOMATION_NOTICE', ruleId: RULE, noticeKey: expect.any(String) }, runAt: clock.now() });
    expect(await gateway.noticeCustomer({ actor: { ...rule, productId: OTHER_PRODUCT }, ticketId, triggerEventId: EVENT, event: 'TICKET_CREATED' })).toEqual({ outcome: 'REFUSED', code: 'TICKET_NOT_FOUND' });
  });

  it('schedules the notice of a rule that runs on «escalation created» after the 5-minute grace wait of ADR-0053, and any other at once', async () => {
    expect(await gateway.noticeCustomer({ actor: rule, ticketId, triggerEventId: '00000000-0000-7000-8000-0000000000a7', event: 'ESCALATION_CREATED' })).toEqual({ outcome: 'DONE' });
    expect(await gateway.noticeCustomer({ actor: rule, ticketId, triggerEventId: '00000000-0000-7000-8000-0000000000a8', event: null })).toEqual({ outcome: 'DONE' });
    const [escalated, byTime] = scheduler.pending();
    expect(escalated).toMatchObject({ payload: { ticketId, kind: 'AUTOMATION_NOTICE', ruleId: RULE, noticeKey: expect.any(String) }, runAt: new Date(clock.now().getTime() + 5 * 60_000) });
    expect(Object.keys(escalated?.payload ?? {}).sort()).toEqual(['kind', 'noticeKey', 'ruleId', 'ticketId']); // the payload the previous release reads too
    expect(byTime).toMatchObject({ runAt: clock.now() });
  });

  it('throws a conflicting write, so the event is handled again', async () => {
    tickets.save = () => Promise.resolve(Err(new ConcurrencyError('Ticket', ticketId)));
    await expect(change({ type: 'SET_PRIORITY', priority: 'HIGH' })).rejects.toBeInstanceOf(ConcurrencyError);
  });
});
