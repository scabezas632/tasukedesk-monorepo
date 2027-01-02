import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeOpenEscalationsReader, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { freezeTicket, officer } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  ReplyMarkNotApplicableError,
  InvalidMessageDataError,
  MessageNotFoundError,
  ReplyCancelNotAllowedError,
  ReplyInCommonReplyError,
  ReplyDeliveryInProgressError,
  ReplyDeliveryStateError,
  MailboxReadOnlyError,
  ReplyNotAllowedError,
  ReplySendNowNotAllowedError,
  ReplySettingsUnavailableError,
  TicketNotFoundError,
  TicketNotModifiableError,
} from '../../domain/ticketing.errors.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { CancelReplyDelivery } from '../cancel-reply-delivery.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import { DELIVER_REPLY_TASK, deliveryKeyOf } from '../reply-delivery-task.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { ResendReply } from '../resend-reply.js';
import { SendReplyNow } from '../send-reply-now.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const SECRET_BODY = 'We refunded the card ending 4242, jane@acme.example.com';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const grace = agent(GRACE, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('replying to the customer (ADR-0008, ADR-0048, golden rules 1 and 4)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let statuses: FakeStatusDirectory;
  let settings: FakeReplySettingsDirectory;
  let teams: FakeTeamDirectory;
  let agents: FakeAgentDirectory;
  let scheduler: InMemoryScheduler;
  let reply: ReplyToCustomer;
  let cancel: CancelReplyDelivery;
  let resend: ResendReply;
  let sendNow: SendReplyNow;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const inSeconds = (seconds: number): Date => new Date(clock.now().getTime() + seconds * 1000);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme Billing', { signature: '{{agent.displayName}}\n{{team.name}} · {{product.name}} · {{ticket.number}}' });
    teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte Acme');
    agents = new FakeAgentDirectory();
    agents.set(ADA, 'Ada Lovelace');
    agents.set(GRACE, 'Grace Hopper');
    agents.set(LINUS, 'Linus Torvalds');
    scheduler = new InMemoryScheduler(ids);
    const uow = new InMemoryUnitOfWork();
    const access = new TicketAccessPolicy();
    reply = new ReplyToCustomer({ tickets, messages, statuses, access, settings, teams, agents, scheduler, unitOfWork: uow, contexts });
    cancel = new CancelReplyDelivery({ tickets, messages, access, scheduler, unitOfWork: uow, contexts });
    resend = new ResendReply({ tickets, messages, statuses, access, scheduler, unitOfWork: uow, contexts });
    sendNow = new SendReplyNow({ tickets, messages, access, scheduler, unitOfWork: uow, contexts });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    messages.clear();
  });

  const stored = async (messageId: string): Promise<Message> => (await messages.findById(messageId)).unwrap();

  describe('ReplyToCustomer', () => {
    it('creates a PUBLIC reply of the agent, SCHEDULED until the end of the product window, and its delivery task, together', async () => {
      const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY }));

      expect(created).toEqual({ messageId: expect.any(String), sendAt: inSeconds(10) });
      const message = await stored(created.messageId);
      expect(message.toSnapshot()).toMatchObject({ visibility: 'PUBLIC', author: { type: 'AGENT', id: ADA }, body: SECRET_BODY, reply: { status: 'SCHEDULED', sendAt: inSeconds(10) } });
      expect(scheduler.pending()).toEqual([
        { id: expect.any(String), type: DELIVER_REPLY_TASK, payload: { messageId: created.messageId }, runAt: inSeconds(10), dedupeKey: deliveryKeyOf(created.messageId), status: 'PENDING' },
      ]);
      expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-scheduled']);
    });

    it('holds the reply of a common reply by its record until the instant it is given, its delivery task there too (ADR-0076 §5, internal only)', async () => {
      const heldBy = { commonReplyId: '00000000-0000-7000-8000-0000000000f9', until: inSeconds(3600) };
      const held = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY, heldBy, correlationId: 'common-1' }));
      expect(held.sendAt).toEqual(inSeconds(3600));
      expect((await stored(held.messageId)).toSnapshot().reply).toMatchObject({ status: 'SCHEDULED', sendAt: inSeconds(3600), heldBy });
      expect(scheduler.pending().map((task) => [task.dedupeKey, task.runAt])).toEqual([[deliveryKeyOf(held.messageId), inSeconds(3600)]]);
      expect(messages.outbox.map((event) => event.correlationId)).toEqual(['common-1']);
    });

    it('puts nothing personal in the task: the message id only (golden rule 7)', async () => {
      expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY }));
      expect(JSON.stringify(scheduler.tasks)).not.toMatch(/4242|acme\.example|Ada/);
    });

    it.each([
      [0, 0],
      [30, 30],
      [60, 60],
    ])('uses the product window of %i s (0 sends at once)', async (window, seconds) => {
      settings.set(PRODUCT, 'Acme Billing', { undoWindowSeconds: window });
      const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
      expect(created.sendAt).toEqual(inSeconds(seconds));
      expect(scheduler.pending()[0]?.runAt).toEqual(inSeconds(seconds));
    });

    it.each([
      [0, 60, 60],
      [30, 60, 60],
      [60, 60, 60],
      [120, 60, 120],
    ])('ADR-0153 §3: with a product window of %i s and a minimum of %i s the reply leaves after %i s, never sooner than the product window', async (window, minimum, seconds) => {
      settings.set(PRODUCT, 'Acme Billing', { undoWindowSeconds: window });
      const created = expectOk(await reply.execute({ bodyFormat: 'MARKDOWN', actor: ada, ticketId, body: 'hi', minimumUndoWindowSeconds: minimum }));
      expect(created.sendAt).toEqual(inSeconds(seconds));
      expect(scheduler.pending()[0]?.runAt).toEqual(inSeconds(seconds));
    });

    it('ADR-0153 §3: a minimum window leaves a held reply at the instant its record gives (ADR-0076 §5)', async () => {
      settings.set(PRODUCT, 'Acme Billing', { undoWindowSeconds: 0 });
      const heldBy = { commonReplyId: '00000000-0000-7000-8000-0000000000f9', until: inSeconds(10) };
      const held = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi', heldBy, minimumUndoWindowSeconds: 60 }));
      expect(held.sendAt).toEqual(inSeconds(10));
      expect(scheduler.pending()[0]?.runAt).toEqual(inSeconds(10));
    });

    it('ADR-0153 §2: keeps the MCP client that wrote the reply with it, and none on a reply without one', async () => {
      const viaClaude = expectOk(await reply.execute({ bodyFormat: 'MARKDOWN', actor: ada, ticketId, body: 'hi', viaMcpClient: 'claude' }));
      const plain = expectOk(await reply.execute({ bodyFormat: 'MARKDOWN', actor: ada, ticketId, body: 'hi again' }));
      expect((await stored(viaClaude.messageId)).toSnapshot().reply).toMatchObject({ viaMcpClient: 'claude' });
      expect((await stored(plain.messageId)).toSnapshot().reply).not.toHaveProperty('viaMcpClient');
      expect(JSON.stringify(messages.outbox)).not.toContain('claude'); // never in an event
    });

    it('resolves the product signature when the reply is written and keeps it with the reply (ADR-0048 §8)', async () => {
      const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
      expect((await stored(created.messageId)).toSnapshot().reply).toMatchObject({
        signature: 'Ada Lovelace\nSoporte Acme · Acme Billing · IBU-1042',
        senderName: 'Ada Lovelace · Acme Billing',
      });
    });

    // ADR-0087 §5 and assumption A7: the signature is markdown with every value escaped, stored in the format of the reply's body.
    describe('a markdown signature', () => {
      const LOGO = '00000000-0000-7000-8000-00000000f001';
      beforeEach(() => {
        settings.set(PRODUCT, 'Acme Billing', { signature: `![Acme](attachment:${LOGO})\n**{{agent.displayName}}**\n[{{team.name}}](https://acme.example) · {{ticket.number}}` });
        agents.set(ADA, 'Ada **[x](https://evil.example)**');
      });

      it('keeps the rendered markdown, values as literal text, with a MARKDOWN reply', async () => {
        const created = expectOk(await reply.execute({ bodyFormat: 'MARKDOWN', actor: ada, ticketId, body: '**hi**' }));
        expect((await stored(created.messageId)).toSnapshot().reply?.signature).toBe(
          `![Acme](attachment:${LOGO})\n**Ada \\*\\*\\[x\\](https://evil.example)\\*\\***\n[Soporte Acme](https://acme.example) · IBU-1042`,
        );
      });

      it('keeps its plain text with a PLAIN reply: no marks, the image by its label in the product\'s language, the link with its address', async () => {
        const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
        expect((await stored(created.messageId)).toSnapshot().reply?.signature).toBe('[imagen: Acme]\nAda **[x](https://evil.example)**\nSoporte Acme <https://acme.example> · IBU-1042');
      });

      it('labels the image in English for a product that writes to its customers in English', async () => {
        settings.set(PRODUCT, 'Acme Billing', { customerLanguage: 'en', signature: `![Acme](attachment:${LOGO})` });
        const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
        expect((await stored(created.messageId)).toSnapshot().reply?.signature).toBe('[image: Acme]');
      });
    });

    it('leaves with the owner team name only, and no signature, when the product says so', async () => {
      settings.set(PRODUCT, 'Acme Billing', { senderName: 'PRODUCT_ONLY', signature: null });
      const created = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
      expect((await stored(created.messageId)).toSnapshot().reply).toMatchObject({ signature: null, senderName: 'Soporte Acme' });
    });

    // Golden rule 1 and ADR-0017: membership of the ticket's OWNER team, whatever the role; nobody else.
    it.each<[string, ActorRef, abstract new (...args: never[]) => DomainError]>([
      ['a SUPERVISOR outside the owner team', agent(LINUS, 'SUPERVISOR', []), ReplyNotAllowedError],
      ['a PRODUCT_ADMIN outside the owner team', agent(LINUS, 'PRODUCT_ADMIN', [SPECIALISTS]), ReplyNotAllowedError],
      ['the customer who owns the ticket', customer, ReplyNotAllowedError],
      ['a specialist', agent(LINUS, 'AGENT', [SPECIALISTS]), TicketNotFoundError],
      ['a tenant admin without a membership', agent(LINUS, null, [], { tenantAdmin: true }), TicketNotFoundError],
      ['an agent of another product', agent(LINUS, 'PRODUCT_ADMIN', [TEAM], { productId: OTHER_PRODUCT }), TicketNotFoundError],
      ['an integration of the product (ADR-0126 §2, golden rule 1)', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: '00000000-0000-7000-8000-00000000c0c1' }, TicketNotFoundError],
    ])('refuses %s, and writes nothing', async (_, actor, error) => {
      expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: 'hi' }), error);
      expect(messages.outbox).toEqual([]);
      expect(scheduler.tasks).toEqual([]);
    });

    it('lets a PRODUCT_ADMIN who is a member of the owner team reply', async () => {
      expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: agent(LINUS, 'PRODUCT_ADMIN', [TEAM]), ticketId, body: 'hi' }));
    });

    it('refuses a CLOSED ticket and writes nothing', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }), TicketNotModifiableError).reason).toBe('CLOSED');
      expect(scheduler.tasks).toEqual([]);
    });

    it('replies on a SOLVED ticket: it is not closed', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.SOLVED);
      expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
    });

    it('refuses an empty body', async () => {
      expect(expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: '  ' }), InvalidMessageDataError).field).toBe('body');
      expect(scheduler.tasks).toEqual([]);
    });

    it('answers "not found" for an unknown ticket or a value that is not an id', async () => {
      expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId: '00000000-0000-7000-8000-000000000999', body: 'hi' }), TicketNotFoundError);
      expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId: 'IBU-1042', body: 'hi' }), TicketNotFoundError);
    });

    it('refuses when the product of the ticket has no reply settings to read', async () => {
      settings = new FakeReplySettingsDirectory();
      reply = new ReplyToCustomer({ tickets, messages, statuses, access: new TicketAccessPolicy(), settings, teams, agents, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts });
      expectErr(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }), ReplySettingsUnavailableError);
    });
  });

  describe('CancelReplyDelivery (the undo: the author, while SCHEDULED)', () => {
    const scheduledBy = async (actor: ActorRef = ada): Promise<string> => expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: SECRET_BODY })).messageId;

    it('cancels the reply and its delivery task, and hands the text back for editing', async () => {
      const messageId = await scheduledBy();
      const cancelled = expectOk(await cancel.execute({ actor: ada, ticketId, messageId }));

      expect(cancelled).toEqual({ messageId, body: SECRET_BODY, bodyFormat: 'PLAIN', attachments: [], copyChange: { add: [], remove: [] }, includeConversation: false, requestMissingFields: false });
      expect((await stored(messageId)).deliveryStatus).toBe('CANCELLED');
      expect(scheduler.pending()).toEqual([]);
      expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-scheduled', 'ticketing.reply-cancelled']);
    });

    it('refuses the undo of a reply held by a common reply, which is undone as a whole (ADR-0076 §5), and leaves its delivery in place', async () => {
      const heldBy = { commonReplyId: '00000000-0000-7000-8000-0000000000f9', until: inSeconds(3600) };
      const { messageId } = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY, heldBy, correlationId: 'common-1' }));
      const before = scheduler.pending();

      expectErr(await cancel.execute({ actor: ada, ticketId, messageId }), ReplyInCommonReplyError);
      expect((await stored(messageId)).deliveryStatus).toBe('SCHEDULED');
      expect(scheduler.pending()).toEqual(before);
      expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-scheduled']);
    });

    it('refuses it once the data of the ticket are frozen, and says nothing of the text (ADR-0191 §5)', async () => {
      const messageId = await scheduledBy();
      await freezeTicket(tickets, ticketId);
      for (const actor of [ada, officer(ada)]) {
        const refused = expectErr(await cancel.execute({ actor, ticketId, messageId }), TicketNotModifiableError);
        expect(refused.reason).toBe('FROZEN');
      }
      expect((await stored(messageId)).deliveryStatus).toBe('SCHEDULED'); // its delivery leaves it FAILED
      expect(scheduler.pending()).toHaveLength(1);
    });

    it('refuses another member of the team: only the author undoes', async () => {
      const messageId = await scheduledBy();
      expectErr(await cancel.execute({ actor: grace, ticketId, messageId }), ReplyCancelNotAllowedError);
      expect((await stored(messageId)).deliveryStatus).toBe('SCHEDULED');
      expect(scheduler.pending()).toHaveLength(1);
    });

    it('refuses a reply the scheduler already claimed: it left (the race was lost)', async () => {
      const messageId = await scheduledBy();
      const claimed = await stored(messageId);
      expectOk(claimed.startSending());
      expectOk(await messages.save(claimed));

      expect(expectErr(await cancel.execute({ actor: ada, ticketId, messageId }), ReplyDeliveryStateError).status).toBe('SENDING');
    });

    it('answers "not found" for a message of another ticket, a note or an unknown id, and for whoever does not see the ticket', async () => {
      const messageId = await scheduledBy();
      expectErr(await cancel.execute({ actor: ada, ticketId, messageId: '00000000-0000-7000-8000-000000000999' }), MessageNotFoundError);
      expectErr(await cancel.execute({ actor: ada, ticketId, messageId: 'nope' }), MessageNotFoundError);
      expectErr(await cancel.execute({ actor: agent(ADA, 'AGENT', [SPECIALISTS]), ticketId, messageId }), TicketNotFoundError);
      const note = expectOk(Message.internalNote({ ticketId: '00000000-0000-7000-8000-0000000000f9', productId: PRODUCT, agentId: ADA, body: 'x' }, contexts.create({ actor: ada })));
      expectOk(await messages.save(note));
      expectErr(await cancel.execute({ actor: ada, ticketId, messageId: note.id }), MessageNotFoundError);
    });
  });

  describe('SendReplyNow ("Enviar ahora": the author ends the undo window, while SCHEDULED)', () => {
    const scheduledBy = async (actor: ActorRef = ada): Promise<string> => expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: SECRET_BODY })).messageId;

    it('makes the reply due now and moves its one delivery task to now', async () => {
      const messageId = await scheduledBy();
      expect(scheduler.pending().map((task) => task.runAt)).toEqual([inSeconds(10)]);

      expect(expectOk(await sendNow.execute({ actor: ada, ticketId, messageId }))).toEqual({ messageId, sendAt: clock.now() });
      expect((await stored(messageId)).toSnapshot().reply?.sendAt).toEqual(clock.now());
      expect(scheduler.pending()).toEqual([expect.objectContaining({ type: DELIVER_REPLY_TASK, dedupeKey: deliveryKeyOf(messageId), runAt: clock.now() })]);
      expect(messages.outbox.map((event) => event.type)).toEqual(['ticketing.reply-scheduled']);
    });

    it('schedules no second delivery when the runner already started the one task: it delivers the reply', async () => {
      const messageId = await scheduledBy();
      scheduler.complete(deliveryKeyOf(messageId));

      expect(expectOk(await sendNow.execute({ actor: ada, ticketId, messageId }))).toEqual({ messageId, sendAt: clock.now() });
      expect(scheduler.pending()).toEqual([]);
    });

    it('takes «Enviar ahora» on a reply held by a common reply and leaves it due with the others: nothing moves earlier (owner decision of 2026-10-21)', async () => {
      const heldBy = { commonReplyId: '00000000-0000-7000-8000-0000000000f9', until: inSeconds(3600) };
      const { messageId } = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY, heldBy, correlationId: 'common-1' }));

      expect(expectOk(await sendNow.execute({ actor: ada, ticketId, messageId }))).toEqual({ messageId, sendAt: inSeconds(3600) });
      expect((await stored(messageId)).toSnapshot().reply?.sendAt).toEqual(inSeconds(3600));
      expect(scheduler.pending().map((task) => task.runAt)).toEqual([inSeconds(3600)]);
    });

    it('refuses another member of the team: only the author ends the window', async () => {
      const messageId = await scheduledBy();
      expectErr(await sendNow.execute({ actor: grace, ticketId, messageId }), ReplySendNowNotAllowedError);
      expect(scheduler.pending().map((task) => task.runAt)).toEqual([inSeconds(10)]);
    });

    it('refuses a reply that already left or was undone, and schedules nothing', async () => {
      const messageId = await scheduledBy();
      expectOk(await cancel.execute({ actor: ada, ticketId, messageId }));

      expect(expectErr(await sendNow.execute({ actor: ada, ticketId, messageId }), ReplyDeliveryStateError).status).toBe('CANCELLED');
      expect(scheduler.pending()).toEqual([]);
    });

    it('answers "not found" to whoever does not see the ticket, and refuses the customer', async () => {
      const messageId = await scheduledBy();
      expectErr(await sendNow.execute({ actor: agent(ADA, 'AGENT', [SPECIALISTS]), ticketId, messageId }), TicketNotFoundError);
      expectErr(await sendNow.execute({ actor: customer, ticketId, messageId }), TicketNotFoundError);
    });
  });

  it('does not hurry a reply of a ticket whose data are frozen (ADR-0191 §5)', async () => {
    const messageId = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: SECRET_BODY })).messageId;
    const before = scheduler.pending();
    await freezeTicket(tickets, ticketId);
    expect(expectErr(await sendNow.execute({ actor: ada, ticketId, messageId }), TicketNotModifiableError).reason).toBe('FROZEN');
    expect(scheduler.pending()).toEqual(before);
  });

  describe('a ticket of a READ_ONLY mailbox (decision of 2026-10-12)', () => {
    const SHADOW = '00000000-0000-7000-8000-0000000000e9';
    const readOnly = async (): Promise<{ reply: ReplyToCustomer; resend: ResendReply }> => {
      const conversations = new InMemoryEmailConversationRepository();
      expectOk(await conversations.save(EmailConversation.start({ ticketId, participants: ['jane@acme.example.com'], senderAuthenticated: true, thread: { mailboxId: SHADOW, threadId: 't1' } })));
      const channelCheck = new CustomerChannelCheck({ anyReadOnly: ({ mailboxIds }) => Promise.resolve(mailboxIds.includes(SHADOW)) }, conversations);
      const deps = { tickets, messages, statuses, access: new TicketAccessPolicy(), settings, teams, agents, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, channelCheck };
      return { reply: new ReplyToCustomer(deps), resend: new ResendReply(deps) };
    };

    it('refuses a public reply in the use case, and schedules nothing (golden rule 1)', async () => {
      const { reply: guarded } = await readOnly();
      expectErr(await guarded.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }), MailboxReadOnlyError);
      expect(scheduler.pending()).toEqual([]);
      expect(messages.outbox).toEqual([]);
    });

    it('refuses to send a failed reply again', async () => {
      const { messageId } = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
      scheduler.complete(deliveryKeyOf(messageId));
      const message = await stored(messageId);
      expectOk(message.startSending());
      expectOk(message.markFailed('MAILBOX_READ_ONLY', contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
      expectOk(await messages.save(message));
      const { resend: guarded } = await readOnly();
      expectErr(await guarded.execute({ actor: grace, ticketId, messageId }), MailboxReadOnlyError);
      expect((await stored(messageId)).deliveryStatus).toBe('FAILED');
    });
  });

  describe('ResendReply (FAILED → SCHEDULED, ADR-0048 §9)', () => {
    const failedReply = async (): Promise<string> => {
      const { messageId } = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi' }));
      scheduler.complete(deliveryKeyOf(messageId));
      const message = await stored(messageId);
      const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(message.startSending());
      expectOk(message.markFailed('RETRIES_EXHAUSTED', ctx));
      expectOk(await messages.save(message));
      return messageId;
    };

    it('lets any member of the owner team send a failed reply again, at once, with a new delivery task', async () => {
      const messageId = await failedReply();
      clock.advance({ minutes: 20 });
      const resent = expectOk(await resend.execute({ actor: grace, ticketId, messageId }));

      expect(resent).toEqual({ messageId, sendAt: clock.now() });
      expect((await stored(messageId)).deliveryStatus).toBe('SCHEDULED');
      expect(scheduler.pending()).toEqual([expect.objectContaining({ type: DELIVER_REPLY_TASK, payload: { messageId }, runAt: clock.now(), dedupeKey: deliveryKeyOf(messageId) })]);
    });

    it('refuses whoever may not reply, and a reply that is not FAILED', async () => {
      const messageId = await failedReply();
      expectErr(await resend.execute({ actor: agent(LINUS, 'SUPERVISOR', []), ticketId, messageId }), ReplyNotAllowedError);
      const { messageId: scheduled } = expectOk(await reply.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'again' }));
      expect(expectErr(await resend.execute({ actor: ada, ticketId, messageId: scheduled }), ReplyDeliveryStateError).status).toBe('SCHEDULED');
    });

    it('never schedules a second delivery while the task of the failed one still holds the reply: it refuses, and the reply stays FAILED', async () => {
      const messageId = await failedReply();
      await scheduler.schedule({ type: DELIVER_REPLY_TASK, payload: { messageId }, runAt: clock.now(), dedupeKey: deliveryKeyOf(messageId) }); // still running

      expectErr(await resend.execute({ actor: ada, ticketId, messageId }), ReplyDeliveryInProgressError);

      expect((await stored(messageId)).deliveryStatus).toBe('FAILED');
      expect(scheduler.pending()).toHaveLength(1);
    });

    it('lets one of two resends at once win (a double click): one delivery task, one SCHEDULED reply', async () => {
      const messageId = await failedReply();

      const results = await Promise.all([resend.execute({ actor: ada, ticketId, messageId }), resend.execute({ actor: grace, ticketId, messageId })]);

      expect(results.filter((result) => result.isOk())).toHaveLength(1);
      expect(scheduler.pending().filter((task) => task.dedupeKey === deliveryKeyOf(messageId))).toHaveLength(1);
      expect((await stored(messageId)).deliveryStatus).toBe('SCHEDULED');
      expect(messages.outbox.filter((event) => event.type === 'ticketing.reply-resent')).toHaveLength(1);
    });

    it('refuses on a CLOSED ticket', async () => {
      const messageId = await failedReply();
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expectErr(await resend.execute({ actor: ada, ticketId, messageId }), TicketNotModifiableError);
    });
  });

  // ADR-0058 §3 (D11): «Esperar respuesta del cliente» only means something while the ticket has open escalations; elsewhere the delivered reply already
  // moves the ticket to WAITING_CUSTOMER. A mark without one is refused, never dropped silently: the agent asked for a pause that would not happen.
  describe('the mark «Esperar respuesta del cliente» (ADR-0058 §3)', () => {
    const withEscalations = (escalations: FakeOpenEscalationsReader) =>
      new ReplyToCustomer({ tickets, messages, statuses, access: new TicketAccessPolicy(), settings, teams, agents, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, escalations });

    it('keeps the mark with the scheduled reply while the ticket has an open escalation; it changes nothing else now (golden rule 4)', async () => {
      const escalations = new FakeOpenEscalationsReader();
      escalations.open(ticketId);
      const { messageId } = expectOk(await withEscalations(escalations).execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'We asked the team: can you send the invoice?', awaitCustomerReply: true }));
      expect((await messages.findById(messageId)).unwrap().awaitsCustomerReply).toBe(true);
      expect((await tickets.findById(ticketId)).unwrap().version).toBe(1);
    });

    it('refuses the mark on a ticket without open escalations with 409 REPLY_MARK_NOT_APPLICABLE, writing nothing', async () => {
      const before = [messages.outbox.length, scheduler.pending().length];
      const refused = expectErr(await withEscalations(new FakeOpenEscalationsReader()).execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi', awaitCustomerReply: true }), ReplyMarkNotApplicableError);
      expect(refused.code).toBe('REPLY_MARK_NOT_APPLICABLE');
      expect([messages.outbox.length, scheduler.pending().length]).toEqual(before);
    });

    it('asks nothing of the escalations for a reply without the mark, and keeps none', async () => {
      const escalations = new FakeOpenEscalationsReader();
      const { messageId } = expectOk(await withEscalations(escalations).execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'hi', awaitCustomerReply: false }));
      expect([escalations.asked, (await messages.findById(messageId)).unwrap().awaitsCustomerReply]).toEqual([[], false]);
    });
  });
});
