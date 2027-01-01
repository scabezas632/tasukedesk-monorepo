import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { EmailConversation } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import type { EmailDetails } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { CustomerChannelCheck } from '../customer-channel-check.js';
import { DeliverReply } from '../deliver-reply.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const BO = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';

/** What an e-mail reply carries of its conversation (ADR-0048 §8), built from PUBLIC messages only (golden rule 2). */
describe('DeliverReply of a reply to an e-mail ticket (ADR-0048 §8)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let channel: FakeCustomerReplyChannel;
  let deliver: DeliverReply;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
  const ada = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
  const email = (messageId: string, quoteStart: number | null = null, signatureStart: number | null = null): EmailDetails => ({ messageId, senderAuthenticated: true, quoteStart, truncated: false, rejectedAttachments: [], signatureStart, inlineImages: [] });

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    channel = new FakeCustomerReplyChannel();
    deliver = new DeliverReply({ tickets, messages, channel, contexts, logger: new FakeAppLogger(), conversations });
    const firstMessageId = ids.next();
    const ticket = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', 1042)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'EMAIL', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageId, firstMessageBody: 'It never arrived', subject: 'My order' },
        system(),
      ),
    );
    expectOk(await tickets.save(ticket));
    ticketId = ticket.id;
    expectOk(await messages.saveReceived(expectOk(Message.openingMessage({ id: firstMessageId, ticketId, contactId: JANE, body: 'It never arrived', email: email('first@example.org') }, system()))));
    clock.advance({ minutes: 1 });
    expectOk(await messages.saveReceived(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'INTERNAL by mail', email: email('note@acme.example.com') }, ada()))));
    clock.advance({ minutes: 1 });
    expectOk(await messages.saveReceived(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: BO, body: 'Me too\n\nOn Monday Jane wrote:\n> It never arrived', email: email('second@example.org', 8) }, system()))));
    expectOk(await conversations.save(EmailConversation.start({ ticketId, participants: ['bo@example.org', 'jane@example.org', 'cy@example.org'], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } })));
  });

  const reply = async (): Promise<string> => {
    clock.advance({ minutes: 1 });
    const scheduled = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Shipped today', signature: 'Ada', senderName: 'Ada · Acme', sendAt: clock.now() }, ada()));
    expectOk(await messages.save(scheduled));
    return scheduled.id;
  };

  it('hands the channel the threading, the copies and the quote of the last customer message, never a note', async () => {
    const messageId = await reply();
    await deliver.execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 });
    expect(channel.handed[0]?.conversation).toEqual({
      cc: ['bo@example.org', 'cy@example.org'],
      threads: [{ mailboxId: MAILBOX, threadId: 'thread-1' }],
      inReplyTo: 'second@example.org',
      references: ['first@example.org', 'second@example.org'],
      quote: { body: 'Me too', at: new Date('2026-10-12T12:02:00.000Z') },
    });
    expect(JSON.stringify(channel.handed)).not.toContain('INTERNAL');
  });

  describe('the quote: the last customer message without its signature nor its quoted history (ADR-0073 §3-4)', () => {
    const lastCustomerMessage = async (body: string, details: EmailDetails): Promise<Date> => {
      clock.advance({ minutes: 1 });
      expectOk(await messages.saveReceived(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: BO, body, email: details }, system()))));
      return clock.now();
    };
    const quoteHanded = async () => {
      await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: await reply(), attempt: 1 });
      return channel.handed[0]?.conversation?.quote;
    };

    it('cuts it where the signature starts, before the quoted history', async () => {
      const body = 'Still nothing.\n\n--\nBo Smith\nAcme Ltd.\n\nOn Monday Jane wrote:\n> It never arrived';
      const at = await lastCustomerMessage(body, email('third@example.org', body.indexOf('On Monday'), body.indexOf('--')));
      expect(await quoteHanded()).toEqual({ body: 'Still nothing.', at });
    });

    it('cuts it at a signature with no quoted history after it', async () => {
      const body = 'Still nothing.\n\nBo Smith\nAcme Ltd.';
      await lastCustomerMessage(body, email('third@example.org', null, body.indexOf('Bo Smith')));
      expect((await quoteHanded())?.body).toBe('Still nothing.');
    });

    it('cuts a message kept before ADR-0073, with no signature start, only at its quoted history: its signature stays (§4)', async () => {
      const body = 'Still nothing.\nBo\n\nOn Monday Jane wrote:\n> It never arrived';
      await lastCustomerMessage(body, email('third@example.org', body.indexOf('On Monday')));
      expect((await quoteHanded())?.body).toBe('Still nothing.\nBo');
    });

    it('quotes nothing when nothing is left once the signature and the history are cut', async () => {
      const body = '--\nBo Smith\n\nOn Monday Jane wrote:\n> It never arrived';
      await lastCustomerMessage(body, email('third@example.org', body.indexOf('On Monday'), 0));
      expect(await quoteHanded()).toBeNull();
    });

    it('quotes nothing when the message is only quoted history', async () => {
      await lastCustomerMessage('> It never arrived', email('third@example.org', 0));
      expect(await quoteHanded()).toBeNull();
    });
  });

  it('keeps the Message-ID the reply left with, and the next reply refers to it', async () => {
    const first = await reply();
    channel.answer({ kind: 'SENT', emailMessageId: 'IBU-1042.abc@acme.example.com' });
    await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: first, attempt: 1 });
    expect((await messages.findById(first)).unwrap().emailMessageId).toBe('IBU-1042.abc@acme.example.com');
    const second = await reply();
    await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: second, attempt: 1 });
    expect(channel.handed[1]?.conversation).toMatchObject({ inReplyTo: 'IBU-1042.abc@acme.example.com', references: ['first@example.org', 'second@example.org', 'IBU-1042.abc@acme.example.com'] });
  });

  it('fails, without handing it to the channel, a reply that was waiting when its ticket was frozen (ADR-0191 §5)', async () => {
    const messageId = await reply();
    const ticket = (await tickets.findById((await messages.findById(messageId)).unwrap().ticketId)).unwrap();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...ticket.toSnapshot(), frozenAt: new Date(0) })));
    expect(await deliver.execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed).toEqual([]);
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'DATA_FROZEN' });
  });

  it('fails, without handing it to the channel, a reply whose ticket came through a READ_ONLY mailbox, also one that waited before the switch (decision of 2026-10-12)', async () => {
    const guarded = new DeliverReply({ tickets, messages, channel, contexts, logger: new FakeAppLogger(), conversations, channelCheck: new CustomerChannelCheck({ anyReadOnly: ({ mailboxIds }) => Promise.resolve(mailboxIds.includes(MAILBOX)) }, conversations) });
    const messageId = await reply();
    expect(await guarded.execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect(channel.handed).toEqual([]);
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply).toMatchObject({ status: 'FAILED', failureReason: 'MAILBOX_READ_ONLY' });
  });

  // ADR-0078 §6: the first reply to an imported ticket answers the other help desk's notifications, so the customer's mail program keeps one conversation.
  describe('a ticket imported from another help desk', () => {
    let importedId: string;
    const importCtx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } });
    const zendesk = (n: number): string => `zd-${String(n)}@acme.zendesk.com`;

    beforeEach(async () => {
      const ticket = expectOk(
        Ticket.import(
          {
            number: expectOk(TicketNumber.of('IBU', 2001)), productId: PRODUCT, ownerTeamId: TEAM, status: { statusId: STATUS, statusCategory: 'OPEN' }, workflowVersion: 1, importedFrom: 'ZENDESK', externalId: '12345',
            contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@example.org', companyId: null }, firstMessageBody: 'Wrong invoice', messageCount: 3,
            createdAt: new Date('2025-03-01T10:00:00.000Z'), statusChangedAt: new Date('2025-03-01T12:00:00.000Z'), lastMessageAt: new Date('2025-03-01T12:00:00.000Z'),
          },
          importCtx(),
        ),
      );
      expectOk(await tickets.save(ticket));
      importedId = ticket.id;
      const old = (minutes: number): Date => new Date(new Date('2025-03-01T10:00:00.000Z').getTime() + minutes * 60_000);
      const imported = (input: { visibility: 'PUBLIC' | 'INTERNAL'; minutes: number; knownMessageIds: string[]; author?: 'CONTACT' | 'AGENT' }) =>
        expectOk(Message.import({ ticketId: importedId, visibility: input.visibility, author: input.author === 'AGENT' ? { type: 'AGENT', id: ADA } : { type: 'CONTACT', id: JANE }, body: input.author === 'AGENT' ? 'Answered there' : 'Wrong invoice', createdAt: old(input.minutes), knownMessageIds: input.knownMessageIds }, importCtx()));
      expectOk(await messages.save(imported({ visibility: 'PUBLIC', minutes: 0, knownMessageIds: [] })));
      expectOk(await messages.save(imported({ visibility: 'PUBLIC', minutes: 30, author: 'AGENT', knownMessageIds: Array.from({ length: 12 }, (_, i) => zendesk(i + 1)) })));
      expectOk(await messages.save(imported({ visibility: 'INTERNAL', minutes: 60, author: 'AGENT', knownMessageIds: ['internal@acme.zendesk.com'] })));
      expectOk(await messages.save(imported({ visibility: 'PUBLIC', minutes: 120, author: 'AGENT', knownMessageIds: Array.from({ length: 12 }, (_, i) => zendesk(i + 13)) })));
      expectOk(await conversations.save(EmailConversation.imported({ ticketId: importedId })));
    });

    const replyToImported = async (): Promise<string> => {
      clock.advance({ minutes: 1 });
      const scheduled = expectOk(Message.scheduleReply({ ticketId: importedId, productId: PRODUCT, agentId: ADA, body: 'Fixed', signature: null, senderName: 'Ada', sendAt: clock.now() }, ada()));
      expectOk(await messages.save(scheduled));
      return scheduled.id;
    };

    it('answers the latest imported Message-ID and refers to the last 20 imported ones, oldest first, in a new thread and never with a note\'s', async () => {
      await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: await replyToImported(), attempt: 1 });
      expect(channel.handed[0]?.conversation).toEqual({
        cc: [],
        threads: [],
        inReplyTo: zendesk(24),
        references: Array.from({ length: 20 }, (_, i) => zendesk(i + 5)),
        quote: { body: 'Wrong invoice', at: new Date('2025-03-01T10:00:00.000Z') }, // the customer's, never a later comment of an agent there
      });
      expect(JSON.stringify(channel.handed)).not.toContain('internal@acme.zendesk.com');
    });

    it('answers Tasuke\'s own reply from the second reply on, as on any ticket', async () => {
      channel.answer({ kind: 'SENT', emailMessageId: 'IBU-2001.abc@acme.example.com' });
      await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: await replyToImported(), attempt: 1 });
      await deliver.execute({ tenantId: TEST_TENANT_ID, messageId: await replyToImported(), attempt: 1 });
      expect(channel.handed[1]?.conversation).toMatchObject({ inReplyTo: 'IBU-2001.abc@acme.example.com', references: [...Array.from({ length: 19 }, (_, i) => zendesk(i + 6)), 'IBU-2001.abc@acme.example.com'] });
    });
  });

  it('delivers a reply whose channel names a Message-ID the message cannot keep, and says so in the log instead of dropping it silently', async () => {
    const logger = new FakeAppLogger();
    const watched = new DeliverReply({ tickets, messages, channel, contexts, logger, conversations });
    const messageId = await reply();
    channel.answer({ kind: 'SENT', emailMessageId: 'not a message id' });
    await watched.execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 });
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply?.status).toBe('SENT');
    expect(logger.warnings).toEqual([{ event: 'reply_message_id_not_kept', fields: { messageId } }]);
  });
});
