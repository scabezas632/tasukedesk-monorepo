import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { aCustomField, FakeAgentDirectory, FakeCustomFieldFormDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryFieldRequestLog } from '../../../../test/in-memory/in-memory-field-request.log.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { FieldRequestLinkUnavailableError, ReplyNotAllowedError, TicketHasNoEmailConversationError } from '../../domain/ticketing.errors.js';
import { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import { DeliverReply } from '../deliver-reply.js';
import type { FieldRequestLink } from '../ports/field-request-link.js';
import { deliveryKeyOf } from '../reply-delivery-task.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { ResendReply } from '../resend-reply.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MAILBOX = '00000000-0000-7000-8000-0000000000d1';
const INVOICE = aCustomField({ id: '00000000-0000-7000-8000-00000000f001', key: 'invoice', label: 'Número de factura', defaultRule: 'REQUIRED' });
const PHOTO = aCustomField({ id: '00000000-0000-7000-8000-00000000f002', key: 'photo', label: 'Foto', type: 'FILE', maxFiles: 1, accepts: ['IMAGE'], defaultRule: 'REQUIRED' });
const NOTE = aCustomField({ id: '00000000-0000-7000-8000-00000000f003', key: 'note', label: 'Nota' });
const DAYS = 24 * 60 * 60 * 1000;

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const outsider: ActorRef = { ...ada, memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }], teamIds: [] };

// ADR-0145 §8: «Pedir al cliente»: an ordinary reply that also asks for the missing fields. Its e-mail carries the link; its text and what is stored never do.
describe('a reply that asks the customer for the missing fields (ADR-0145 §8)', () => {
  let clock: FakeClock;
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let scheduler: InMemoryScheduler;
  let forms: FakeCustomFieldFormDirectory;
  let requests: InMemoryFieldRequestLog;
  let channel: FakeCustomerReplyChannel;
  let logger: FakeAppLogger;
  let canIssue: boolean;
  let issued: Array<{ requestId: string; tenantId: string; expiresAt: Date }>;
  let reply: ReplyToCustomer;
  let cancel: CancelReplyDelivery;
  let resend: ResendReply;
  let deliver: DeliverReply;
  let ticketId: string;

  const ask = (extra: { actor?: ActorRef; requestMissingFields?: boolean } = {}) => reply.execute({ actor: ada, ticketId, body: 'Nos faltan unos datos', bodyFormat: 'MARKDOWN', requestMissingFields: true, ...extra });
  const asked = async (): Promise<string> => expectOk(await ask()).messageId;
  const run = (messageId: string, attempt = 1) => deliver.execute({ tenantId: TEST_TENANT_ID, messageId, attempt });
  const stored = async (messageId: string) => (await messages.findById(messageId)).unwrap();
  const answer = async (values: Readonly<Record<string, string>>): Promise<void> => {
    const ticket = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    const customFields = [INVOICE, PHOTO, NOTE].flatMap((field) => (values[field.key] === undefined ? [] : [{ fieldId: field.id, key: field.key, type: field.type, value: field.type === 'FILE' ? [values[field.key] as string] : (values[field.key] as string) }]));
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket, customFields } as never)));
  };

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-14T12:00:00.000Z'));
    const ids = new FakeIdGenerator();
    const contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    scheduler = new InMemoryScheduler(ids);
    forms = new FakeCustomFieldFormDirectory();
    forms.define(PRODUCT, [INVOICE, PHOTO, NOTE]);
    requests = new InMemoryFieldRequestLog();
    channel = new FakeCustomerReplyChannel();
    logger = new FakeAppLogger();
    canIssue = true;
    issued = [];
    const fieldRequestLink: FieldRequestLink = {
      get canIssue() {
        return canIssue;
      },
      linkFor: (input) => {
        issued.push(input);
        return Promise.resolve(`https://api.example.com/v1/public/field-requests/${input.requestId}`);
      },
    };
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme Billing', { signature: null });
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    const agents = new FakeAgentDirectory();
    agents.set(ADA, 'Ada Lovelace');
    const common = { tickets, messages, access: new TicketAccessPolicy(), scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts };
    reply = new ReplyToCustomer({ ...common, statuses, settings, teams, agents, conversations, supportAddresses: { isMailboxAddress: () => Promise.resolve(false) }, fieldRequestLink });
    cancel = new CancelReplyDelivery(common);
    resend = new ResendReply({ ...common, statuses });
    deliver = new DeliverReply({ tickets, messages, channel, contexts, logger, conversations, fieldRequests: { customFields: forms, log: requests, link: fieldRequestLink } });
    const opened = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', 1042)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Duplicate charge' },
        contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    expectOk(await conversations.save(EmailConversation.start({ ticketId, participants: [], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 't1' } })));
  });

  describe('writing it', () => {
    it('keeps that it asks, apart from its text, and asks for nothing until it leaves', async () => {
      const message = await stored(await asked());
      expect(message.fieldRequestId).toEqual(expect.any(String));
      expect(message.toSnapshot().body).toBe('Nos faltan unos datos');
      expect([issued, requests.records()]).toEqual([[], []]);
    });

    it('is for who may reply to the customer (golden rule 1), and only on an e-mail ticket', async () => {
      expectErr(await ask({ actor: outsider }), ReplyNotAllowedError);
      conversations = new InMemoryEmailConversationRepository();
      reply = new ReplyToCustomer({ ...(reply as unknown as { deps: ConstructorParameters<typeof ReplyToCustomer>[0] }).deps, conversations });
      expectErr(await ask(), TicketHasNoEmailConversationError);
      expectOk(await ask({ requestMissingFields: false }));
      expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-scheduled']);
    });

    it('is refused when the installation cannot sign a link: the text would name one that is not there', async () => {
      canIssue = false;
      expect(expectErr(await ask(), FieldRequestLinkUnavailableError).code).toBe('FIELD_REQUEST_LINK_UNAVAILABLE');
      expect(scheduler.pending()).toEqual([]);
      expectOk(await ask({ requestMissingFields: false }));
    });

    it('comes back with the undo, which leaves no request', async () => {
      const messageId = await asked();
      expect(expectOk(await cancel.execute({ actor: ada, ticketId, messageId }))).toMatchObject({ body: 'Nos faltan unos datos', requestMissingFields: true });
      await run(messageId);
      expect([channel.handed, issued, requests.records()]).toEqual([[], [], []]);
      const plain = expectOk(await ask({ requestMissingFields: false })).messageId;
      expect(expectOk(await cancel.execute({ actor: ada, ticketId, messageId: plain }))).toMatchObject({ requestMissingFields: false });
    });
  });

  describe('sending it', () => {
    it('gives the channel the link apart from the text, and records the request: the required fields it misses, for 14 days', async () => {
      const messageId = await asked();
      const id = (await stored(messageId)).fieldRequestId as string;
      const expiresAt = new Date(clock.now().getTime() + 14 * DAYS);

      expect(await run(messageId)).toEqual({ kind: 'COMPLETED' });

      expect(channel.handed).toHaveLength(1);
      expect(channel.handed[0]).toMatchObject({ body: 'Nos faltan unos datos', fieldsLink: `https://api.example.com/v1/public/field-requests/${id}` });
      expect(issued).toEqual([{ requestId: id, tenantId: TEST_TENANT_ID, expiresAt }]);
      expect(requests.records()).toEqual([{ id, ticketId, contactId: JANE, ruleId: null, fieldIds: [INVOICE.id, PHOTO.id], requestedAt: clock.now(), expiresAt }]);
      const sent = await stored(messageId);
      expect([sent.deliveryStatus, sent.fieldRequestId]).toEqual(['SENT', id]);
      expect(JSON.stringify([sent.toSnapshot(), messages.outbox, logger])).not.toContain('field-requests');
    });

    it('asks only for what is still missing when it leaves', async () => {
      const messageId = await asked();
      await answer({ invoice: 'F-1' });
      await run(messageId);
      expect(requests.records().map((request) => request.fieldIds)).toEqual([[PHOTO.id]]);
    });

    it('leaves without the link, and stops saying it has one, when nothing required is missing any more', async () => {
      const messageId = await asked();
      await answer({ invoice: 'F-1', photo: '00000000-0000-7000-8000-0000000000f7' });
      await run(messageId);
      expect(channel.handed[0]).not.toHaveProperty('fieldsLink');
      expect([issued, requests.records()]).toEqual([[], []]);
      const sent = await stored(messageId);
      expect([sent.deliveryStatus, sent.fieldRequestId]).toEqual(['SENT', undefined]);
    });

    it('leaves without the link, and tells an operator, when the installation lost its key meanwhile', async () => {
      const messageId = await asked();
      canIssue = false;
      await run(messageId);
      expect(channel.handed[0]).not.toHaveProperty('fieldsLink');
      expect((await stored(messageId)).fieldRequestId).toBeUndefined();
      expect(logger.warnings.map((line) => line.event)).toContain('reply_field_request_link_unavailable');
    });

    it('records one request however many attempts a send takes, with the link of the same request in each', async () => {
      const messageId = await asked();
      channel.answer({ kind: 'TRANSIENT_FAILURE' });
      await run(messageId);
      expect(requests.records()).toEqual([]);
      clock.advance({ minutes: 1 });
      await run(messageId, 2);
      expect(new Set(channel.handed.map((handed) => handed.fieldsLink)).size).toBe(1);
      expect(requests.records()).toHaveLength(1);
    });

    it('makes no request for a reply that never left, and a new one, with its own days, when it is sent again', async () => {
      const messageId = await asked();
      channel.answer({ kind: 'PERMANENT_FAILURE', reason: 'RECIPIENT_REJECTED' });
      await run(messageId);
      expect(requests.records()).toEqual([]);
      const first = channel.handed[0]?.fieldsLink;
      clock.advance({ minutes: 48 * 60 });
      scheduler.complete(deliveryKeyOf(messageId));
      expectOk(await resend.execute({ actor: ada, ticketId, messageId }));
      await run(messageId);
      expect(channel.handed[1]?.fieldsLink).toEqual(expect.any(String));
      expect(channel.handed[1]?.fieldsLink).not.toBe(first);
      expect(requests.records()).toMatchObject([{ id: (await stored(messageId)).fieldRequestId, expiresAt: new Date(clock.now().getTime() + 14 * DAYS) }]);
    });

    it('may ask as many times as the agent wants, and counts as asked for a rule by event (§3)', async () => {
      await run(await asked());
      await run(await asked());
      expect(requests.records()).toHaveLength(2);
      expect([...(await requests.requestedFieldIds(ticketId))].sort()).toEqual([INVOICE.id, PHOTO.id]);
    });

    it.each([
      ['the reply could not be marked as delivered', () => {
        const save = messages.save.bind(messages);
        return vi.spyOn(messages, 'save').mockImplementation((message) => (channel.handed.length > 0 ? Promise.reject(new Error('the store is down')) : save(message)));
      }, 1],
      ['the request could not be recorded', () => vi.spyOn(requests, 'record').mockRejectedValueOnce(new Error('the store is down')), 0],
    ])('keeps one request, the one its link names, when the e-mail left but %s', async (_, breakAfterSending, recordedThen) => {
      const messageId = await asked();
      const id = (await stored(messageId)).fieldRequestId as string;
      const broken = breakAfterSending();
      await run(messageId).catch(() => undefined);
      broken.mockRestore();
      expect(channel.handed).toHaveLength(1);
      expect(requests.records()).toHaveLength(recordedThen);
      await run(messageId, 2);
      expect(requests.records().map((request) => request.id)).toEqual([id]);
      expect(channel.handed.map((outbound) => outbound.fieldsLink?.endsWith(id))).toEqual([true, true]);
      expect((await stored(messageId)).deliveryStatus).toBe('SENT');
    });

    it('never asks for a field the product fills: its options, a value it suggests or its context', async () => {
      const required = { defaultRule: 'REQUIRED' } as const;
      const project = aCustomField({ ...required, id: '00000000-0000-7000-8000-00000000f010', key: 'projectId', type: 'SELECT', source: 'HOST' });
      const company = aCustomField({ ...required, id: '00000000-0000-7000-8000-00000000f011', key: 'companyId', fill: 'SUGGESTED' });
      const version = aCustomField({ ...required, id: '00000000-0000-7000-8000-00000000f012', key: 'appVersion', fill: 'CONTEXT' });
      forms.define(PRODUCT, [project, company, version, INVOICE, PHOTO, NOTE]);
      await run(await asked());
      expect(requests.records().map((request) => request.fieldIds)).toEqual([[INVOICE.id, PHOTO.id]]);
    });

    it('hands the link to the channel only: not to what is stored or published, nor to a later e-mail that includes the conversation', async () => {
      const first = await asked();
      await run(first);
      const later = expectOk(await reply.execute({ actor: ada, ticketId, body: 'Gracias', bodyFormat: 'MARKDOWN', includeConversation: true })).messageId;
      await run(later);
      expect(channel.handed[0]?.fieldsLink).toContain('field-requests');
      expect(channel.handed[1]?.conversation?.history).not.toHaveLength(0);
      expect(JSON.stringify([channel.handed[1], (await stored(first)).toSnapshot(), messages.outbox, logger])).not.toContain('field-requests');
    });

    it('gives an ordinary reply nothing, and never reads the form for it', async () => {
      await run(expectOk(await ask({ requestMissingFields: false })).messageId);
      expect(channel.handed[0]).not.toHaveProperty('fieldsLink');
      expect([forms.asked, requests.records()]).toEqual([[], []]);
    });
  });
});
