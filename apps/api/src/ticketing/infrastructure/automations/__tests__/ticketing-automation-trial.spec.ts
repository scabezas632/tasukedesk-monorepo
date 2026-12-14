import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeCustomFieldFormDirectory, FakeOpenEscalationsReader, FakeProductAgentDirectory, FakeReplySettingsDirectory, FakeSlaTermsDirectory, FakeStatusDirectory, FakeTagDirectory, FakeTopicDirectory, FakeWorkflowDirectory, slaOn } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { InMemorySupportAddressDirectory, InMemorySystemNoticeLog } from '../../../../../test/in-memory/in-memory-system-notice.log.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AutomationActor, AutomationTicketChange, AutomationTicketGateway } from '../../../../automations/application/ports/automation-ticket.gateway.js';
import type { AutomationEvent } from '../../../../automations/domain/automation-rule.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { CustomerChannelCheck } from '../../../application/customer-channel-check.js';
import { SystemNoticeKind } from '../../../application/system-notice.policy.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { EmailConversation } from '../../../domain/email-conversation.js';
import { Message } from '../../../domain/message.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { TicketingAutomationTrial } from '../ticketing-automation-trial.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const TAG = '00000000-0000-7000-8000-0000000000d7';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';
const RULE = '00000000-0000-7000-8000-0000000000f9';
const EVENT = '00000000-0000-7000-8000-0000000000a9';
const HOUR_MS = 3_600_000;

const rule: AutomationActor = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('TicketingAutomationTrial (ADR-0148 §5: the use cases of ticketing, over ports that keep nothing)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let dependencies: InMemoryTicketDependencyRepository;
  let escalations: FakeOpenEscalationsReader;
  let slaTerms: FakeSlaTermsDirectory;
  let log: InMemorySystemNoticeLog;
  let addresses: InMemorySupportAddressDirectory;
  let readOnly: boolean;
  let trial: TicketingAutomationTrial;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-12-14T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  const store = async (options: { from?: string; authenticated?: boolean; ticket?: Partial<TicketSnapshot> } = {}): Promise<string> => {
    const firstMessageId = ids.next();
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
          contact: { displayName: 'Jane Doe', email: options.from ?? 'jane@example.org', companyId: null },
          firstMessageId,
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    tickets.clear();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...options.ticket, version: 0 })));
    const email = { messageId: `${firstMessageId}@example.org`, senderAuthenticated: options.authenticated ?? true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: opened.id, contactId: JANE, body: 'My invoice is wrong', email }, system))));
    expectOk(await conversations.save(EmailConversation.start({ ticketId: opened.id, participants: [], senderAuthenticated: email.senderAuthenticated, thread: { mailboxId: MAILBOX, threadId: firstMessageId } })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const change = (gateway: AutomationTicketGateway, value: AutomationTicketChange) => gateway.change({ actor: rule, ticketId, change: value, correlationId: `automation:${EVENT}` });
  const notice = (event: AutomationEvent | null = 'TICKET_CREATED', gateway = trial.open()) =>
    gateway.noticeCustomer({ actor: rule, ticketId, triggerEventId: EVENT, event });
  const stored = async () => JSON.stringify({ tickets: tickets.snapshots(), outbox: tickets.outbox, messages: (await messages.findByTicket(ticketId)).map((message) => message.toSnapshot()) });

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    dependencies = new InMemoryTicketDependencyRepository();
    escalations = new FakeOpenEscalationsReader();
    slaTerms = new FakeSlaTermsDirectory();
    log = new InMemorySystemNoticeLog();
    addresses = new InMemorySupportAddressDirectory();
    addresses.add('soporte@acme.example.com');
    readOnly = false;
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW, StatusCategory.NEW);
    statuses.set(PRODUCT, OPEN, StatusCategory.OPEN);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    const workflows = new FakeWorkflowDirectory();
    const conditions = { minimumRole: null, assigneeOnly: false, teamIds: [] };
    workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: OPEN, toCategory: StatusCategory.OPEN, conditions });
    workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions, validators: ['NO_OPEN_ESCALATIONS'] });
    const agents = new FakeProductAgentDirectory();
    agents.add(PRODUCT, LINUS, 'AGENT');
    const topics = new FakeTopicDirectory();
    topics.allow(PRODUCT, TOPIC);
    const tags = new FakeTagDirectory();
    tags.allow(PRODUCT, TAG);
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme');
    trial = new TicketingAutomationTrial({
      tickets, messages, conversations, dependencies, statuses, workflows, escalations, agents, topics, tags, slaTerms, settings, addresses, clock, contexts,
      notices: log,
      channelCheck: new CustomerChannelCheck({ anyReadOnly: () => Promise.resolve(readOnly) }, conversations),
      companyTags: { tagsOf: () => Promise.resolve([]) },
      customFields: new FakeCustomFieldFormDirectory(),
      access: new TicketAccessPolicy(),
    });
    ticketId = await store();
  });

  it('makes every change of a rule in the trial only: the ticket, its messages and its events stay as they were', async () => {
    const before = await stored();
    const gateway = trial.open();
    const changes: AutomationTicketChange[] = [
      { type: 'SET_ASSIGNEE', agentId: LINUS },
      { type: 'SET_PRIORITY', priority: 'URGENT' },
      { type: 'SET_TOPIC', topicId: TOPIC },
      { type: 'ADD_TICKET_TAG', tagId: TAG },
      { type: 'SET_STATUS_CATEGORY', category: 'OPEN' },
      { type: 'ADD_INTERNAL_NOTE', triggerEventId: EVENT, actionIndex: 5, note: { kind: 'TEXT', text: 'Mirar hoy' } },
    ];
    for (const value of changes) expect(await change(gateway, value), value.type).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap()).toMatchObject({ assigneeId: LINUS, priority: 'URGENT', topicId: TOPIC, tagIds: [TAG], statusId: OPEN, statusCategory: 'OPEN' });
    expect(await stored()).toBe(before);
    expect((await trial.open().factsOf(ticketId)).unwrap()).toMatchObject({ assigneeId: null, priority: 'NORMAL', topicId: null, tagIds: [], statusId: NEW }); // another trial starts over
  });

  it('answers what the use cases answer: no change, or the code of a refusal', async () => {
    const gateway = trial.open();
    expect(await change(gateway, { type: 'SET_PRIORITY', priority: 'NORMAL' })).toEqual({ outcome: 'UNCHANGED' });
    expect(await change(gateway, { type: 'SET_TOPIC', topicId: LINUS })).toEqual({ outcome: 'REFUSED', code: 'TOPIC_NOT_AVAILABLE' });
    expect(await change(gateway, { type: 'SET_STATUS', statusId: SOLVED })).toMatchObject({ outcome: 'REFUSED' });
    expect(await change(gateway, { type: 'SET_STATUS', statusId: OPEN })).toEqual({ outcome: 'DONE' });
    expect(await change(gateway, { type: 'SET_STATUS', statusId: SOLVED })).toEqual({ outcome: 'DONE' }); // along the edge of the status the trial is in
  });

  it('keeps golden rule 6: a ticket with an open escalation is not solved in a trial either', async () => {
    escalations.open(ticketId);
    const gateway = trial.open();
    await change(gateway, { type: 'SET_STATUS', statusId: OPEN });
    expect(await change(gateway, { type: 'SET_STATUS', statusId: SOLVED })).toEqual({ outcome: 'REFUSED', code: 'TRANSITION_VALIDATION_FAILED' });
  });

  it('moves the clocks of the SLA in the trial, and schedules none of their notices', async () => {
    slaTerms.configure(PRODUCT, slaOn());
    const running = (minutes: number) => ({ targetMinutes: minutes, elapsedMinutes: 0, state: 'RUNNING' as const, since: clock.now(), dueAt: new Date(clock.now().getTime() + minutes * 60_000), breachedAt: null, metAt: null });
    ticketId = await store({ ticket: { sla: { policyId: null, pausedForCustomerReply: false, firstResponse: running(60), resolution: running(480), noticesSent: [], suspended: false, firstResponseSuspended: false } } });
    const before = await stored();
    const gateway = trial.open();
    expect(await change(gateway, { type: 'SET_PRIORITY', priority: 'URGENT' })).toEqual({ outcome: 'DONE' });
    expect((await gateway.factsOf(ticketId)).unwrap().sla).toEqual({ FIRST_RESPONSE: 'ON_TIME', RESOLUTION: 'ON_TIME' });
    expect(await stored()).toBe(before);
  });

  it('never walks the tickets of a product', () => {
    expect(() => trial.open().ticketsInStatusBefore({ productId: PRODUCT, enteredBefore: clock.now(), status: null }, 10)).toThrow('A trial does not use AutomationTicketGateway.ticketsInStatusBefore');
  });

  describe('the notice to the customer: whether it would leave, and it never does', () => {
    it('would leave for an e-mail ticket of an authenticated sender, and opens no record of it', async () => {
      expect(await notice()).toEqual({ outcome: 'DONE' });
      expect(log.records()).toEqual([]);
    });

    it.each<[string, () => Promise<void> | void, string]>([
      ['the ticket did not come by e-mail', async () => { ticketId = await store({ ticket: { source: 'WEB' } }); }, 'NOT_EMAIL'],
      ['its sender was not authenticated', async () => { ticketId = await store({ authenticated: false }); }, 'SENDER_NOT_AUTHENTICATED'],
      ['its sender is a machine', async () => { ticketId = await store({ from: 'no-reply@shop.example.com' }); }, 'SYSTEM_ADDRESS'],
      ['its sender is a mailbox of ours', async () => { ticketId = await store({ from: 'soporte+x@acme.example.com' }); }, 'OWN_MAILBOX'],
      ['its mailbox only reads', () => { readOnly = true; }, 'MAILBOX_READ_ONLY'],
    ])('would not when %s', async (_, arrange, code) => {
      await arrange();
      expect(await notice()).toEqual({ outcome: 'REFUSED', code });
    });

    it('keeps the guards of the escalation notice for a rule on «escalation created», whose window it supposes open', async () => {
      expect(await notice('ESCALATION_CREATED')).toEqual({ outcome: 'DONE' });
      const record = await log.open({ id: ids.next(), ticketId, kind: SystemNoticeKind.ESCALATION_NOTICE, productId: PRODUCT, at: new Date(clock.now().getTime() - HOUR_MS), windowKey: EVENT });
      await log.settle(record.id, { status: 'SENT', at: new Date(clock.now().getTime() - HOUR_MS) });
      expect(await notice('ESCALATION_CREATED')).toEqual({ outcome: 'REFUSED', code: 'NOTIFIED_RECENTLY' });
      expect(await notice('TICKET_CREATED')).toEqual({ outcome: 'DONE' });
      const gateway = trial.open();
      await change(gateway, { type: 'SET_STATUS', statusId: OPEN });
      await change(gateway, { type: 'SET_STATUS', statusId: SOLVED }); // by an earlier action of the same rule
      expect(await notice('ESCALATION_CREATED', gateway)).toEqual({ outcome: 'REFUSED', code: 'TICKET_RESOLVED' });
    });
  });
});
