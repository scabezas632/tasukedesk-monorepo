import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryEmailConversationRepository } from '../../../../test/in-memory/in-memory-email-conversation.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemorySupportAddressDirectory } from '../../../../test/in-memory/in-memory-system-notice.log.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Attachment, AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import { EmailConversation, MAX_PARTICIPANTS } from '../../domain/email-conversation.js';
import { Message } from '../../domain/message.js';
import type { EmailDetails } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { DeliverReply, MAX_HISTORY_CHARACTERS } from '../deliver-reply.js';
import type { ParticipantContact, ParticipantContactsDirectory } from '../ports/participant-contacts.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const BO = '00000000-0000-7000-8000-0000000000ca';
const CY = '00000000-0000-7000-8000-0000000000cb';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const MAILBOX = '00000000-0000-7000-8000-0000000000e9';

/** The contacts the product knows among the participants (ADR-0127 §1), set by the test. */
class FakeParticipantContacts implements ParticipantContactsDirectory {
  readonly asked: Array<{ addresses: readonly string[]; productId: string }> = [];
  constructor(private readonly known: readonly ParticipantContact[]) {}
  contactsByAddresses(addresses: readonly string[], productId: string): Promise<readonly ParticipantContact[]> {
    this.asked.push({ addresses: [...addresses], productId });
    return Promise.resolve(this.known.filter((contact) => addresses.includes(contact.address)));
  }
}

/** ADR-0141 §3, §5: the copy a reply leaves with, and the conversation it carries when the agent asks for it. */
describe('DeliverReply with copy changes and the conversation (ADR-0141 §3, §5)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let conversations: InMemoryEmailConversationRepository;
  let attachments: InMemoryAttachmentRepository;
  let channel: FakeCustomerReplyChannel;
  let supportAddresses: InMemorySupportAddressDirectory;
  let participantContacts: FakeParticipantContacts;
  let logger: FakeAppLogger;
  let deliver: DeliverReply;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'email-intake' } });
  const ada = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
  const email = (messageId: string): EmailDetails => ({ messageId, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [] });
  const run = async (messageId: string) => deliver.execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 });

  const reply = async (extra: { copyChange?: { add: string[]; remove: string[] }; includeConversation?: boolean; body?: string } = {}): Promise<string> => {
    clock.advance({ minutes: 1 });
    const scheduled = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: extra.body ?? 'Shipped today', signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), ...(extra.copyChange === undefined ? {} : { copyChange: extra.copyChange }), ...(extra.includeConversation === undefined ? {} : { includeConversation: extra.includeConversation }) }, ada()));
    expectOk(await messages.save(scheduled));
    return scheduled.id;
  };
  const delivered = async (body: string): Promise<string> => {
    const id = await reply({ body });
    expectOk(await messages.findById(id).then(async (found) => { const message = found.unwrap(); expectOk(message.startSending()); expectOk(message.markDelivered(system())); return messages.save(message); }));
    return id;
  };
  const customerSays = async (body: string, contactId = JANE, attachmentIds: readonly string[] = []): Promise<string> => {
    clock.advance({ minutes: 1 });
    const message = expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId, body, attachmentIds, email: email(`m${String(ids.next())}@example.org`) }, system()));
    expectOk(await messages.saveReceived(message));
    return message.id;
  };
  const copyHanded = () => channel.handed[0]?.conversation?.cc;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    conversations = new InMemoryEmailConversationRepository();
    attachments = new InMemoryAttachmentRepository();
    channel = new FakeCustomerReplyChannel();
    supportAddresses = new InMemorySupportAddressDirectory();
    participantContacts = new FakeParticipantContacts([{ address: 'bo@example.org', contactId: BO, displayName: 'Bo Smith' }]);
    logger = new FakeAppLogger();
    deliver = new DeliverReply({ tickets, messages, channel, contexts, logger, conversations, attachments, supportAddresses, participantContacts });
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
    expectOk(await conversations.save(EmailConversation.start({ ticketId, participants: ['bo@example.org', 'jane@example.org', 'cy@example.org'], senderAuthenticated: true, thread: { mailboxId: MAILBOX, threadId: 'thread-1' } })));
  });

  describe('the copy (§3)', () => {
    it('leaves with the copy of the ticket when the reply changes nothing', async () => {
      await run(await reply());
      expect(copyHanded()).toEqual(['bo@example.org', 'cy@example.org']);
    });

    it('takes out what the reply removes and puts in what it adds, after the ones already in copy', async () => {
      await run(await reply({ copyChange: { add: ['new@example.org'], remove: ['bo@example.org'] } }));
      expect(copyHanded()).toEqual(['cy@example.org', 'new@example.org']);
    });

    it('normalizes and deduplicates what the reply adds, and never copies the contact', async () => {
      await run(await reply({ copyChange: { add: [' New@Example.org ', 'new@example.org', 'CY@example.org', 'jane@example.org'], remove: [] } }));
      expect(copyHanded()).toEqual(['bo@example.org', 'cy@example.org', 'new@example.org']);
    });

    it('leaves with what fits in the ticket copy of 50, where the contact counts when they are a participant', async () => {
      const many = Array.from({ length: MAX_PARTICIPANTS }, (_, index) => `extra${String(index)}@example.org`);
      await run(await reply({ copyChange: { add: many, remove: [] } }));
      expect(copyHanded()).toHaveLength(MAX_PARTICIPANTS - 1); // jane@example.org, the contact, is one of the participants
      expect(copyHanded()?.slice(0, 2)).toEqual(['bo@example.org', 'cy@example.org']);
    });

    it('leaves out an addition that became a support mailbox while the reply waited, and warns with ids only', async () => {
      supportAddresses.add('help@acme.example.com');
      const messageId = await reply({ copyChange: { add: ['help+billing@acme.example.com', 'new@example.org'], remove: [] } });
      await run(messageId);
      expect(copyHanded()).toEqual(['bo@example.org', 'cy@example.org', 'new@example.org']);
      expect(logger.warnings).toContainEqual({ event: 'reply_copy_support_mailboxes_left_out', fields: { messageId, count: 1 } });
    });

    it('hands nothing to the channel when the support mailboxes cannot be read: the task tries again', async () => {
      vi.spyOn(supportAddresses, 'isMailboxAddress').mockRejectedValue(new Error('support mailboxes unavailable'));
      const messageId = await reply({ copyChange: { add: ['new@example.org'], remove: [] } });
      await expect(run(messageId)).rejects.toThrow('support mailboxes unavailable');
      expect(channel.handed).toEqual([]);
    });

    it('records on the reply the copy it left with, for its delivery effects', async () => {
      const messageId = await reply({ copyChange: { add: ['new@example.org'], remove: ['bo@example.org'] } });
      await run(messageId);
      expect((await messages.findById(messageId)).unwrap().deliveredCopy).toEqual(['cy@example.org', 'new@example.org']);
    });

    it('does not change the copy of the ticket by itself: that is the effect of the delivery (golden rule 4)', async () => {
      await run(await reply({ copyChange: { add: ['new@example.org'], remove: ['bo@example.org'] } }));
      expect((await conversations.findByTicket(ticketId)).unwrap().participants).toEqual(['bo@example.org', 'jane@example.org', 'cy@example.org']);
    });
  });

  describe('«Incluir la conversación» (§5)', () => {
    it('hands no history, and keeps the quote, when the reply does not ask for it', async () => {
      await customerSays('Still nothing');
      await run(await reply());
      expect(channel.handed[0]?.conversation?.history).toBeUndefined();
      expect(channel.handed[0]?.conversation?.quote).toMatchObject({ body: 'Still nothing' });
    });

    it('hands the public messages newest first with who wrote them, and leaves the quote out', async () => {
      await customerSays('Still nothing');
      expectOk(await messages.saveReceived(expectOk(Message.internalNote({ ticketId, productId: PRODUCT, agentId: ADA, body: 'INTERNAL: refund first' }, ada()))));
      await delivered('We are checking');
      await run(await reply({ includeConversation: true }));
      const conversation = channel.handed[0]?.conversation;
      expect(conversation?.history?.map((entry) => [entry.author, entry.body, entry.bodyFormat, entry.at])).toEqual([
        ['Ada · Acme', 'We are checking', 'PLAIN', expect.any(Date)],
        ['Jane Doe', 'Still nothing', 'PLAIN', expect.any(Date)],
        ['Jane Doe', 'It never arrived', 'PLAIN', expect.any(Date)],
      ]);
      expect(conversation?.quote).toBeNull();
      expect(JSON.stringify(channel.handed)).not.toContain('INTERNAL');
    });

    it('leaves out a reply that has not reached the customer, and the reply being delivered', async () => {
      await reply({ body: 'Still scheduled' });
      await run(await reply({ includeConversation: true, body: 'This one' }));
      expect(channel.handed[0]?.conversation?.history?.map((entry) => entry.body)).toEqual(['It never arrived']);
    });

    it('skips a customer message that said nothing but quoted history: it takes no slot', async () => {
      clock.advance({ minutes: 1 });
      const quotedOnly = { ...email(`m${String(ids.next())}@example.org`), quoteStart: 0 };
      expectOk(await messages.saveReceived(expectOk(Message.customerMessage({ ticketId, productId: PRODUCT, contactId: JANE, body: '> On Monday you wrote: hello', attachmentIds: [], email: quotedOnly }, system()))));
      await run(await reply({ includeConversation: true }));
      expect(channel.handed[0]?.conversation?.history?.map((entry) => entry.body)).toEqual(['It never arrived']);
    });

    it('hands the last 20 messages only', async () => {
      for (let n = 1; n <= 25; n += 1) await customerSays(`Message ${String(n)}`);
      await run(await reply({ includeConversation: true }));
      const history = channel.handed[0]?.conversation?.history ?? [];
      expect(history).toHaveLength(20);
      expect(history[0]?.body).toBe('Message 25');
      expect(history[19]?.body).toBe('Message 6');
    });

    it('hands the names of the files of a message, never the files', async () => {
      const fileId = ids.next();
      const messageId = await customerSays('See the file', JANE, [fileId]);
      const attached = expectOk(Attachment.upload({ id: fileId, ticketId, agentId: ADA, filename: 'invoice.pdf', type: 'PDF' as never, size: 3, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: clock.now() }, AttachmentLimits.DEFAULTS));
      expectOk(attached.linkTo(messageId, { ticketId, agentId: ADA }));
      await attachments.add(attached);
      await attachments.link(attached);
      await run(await reply({ includeConversation: true }));
      const entry = channel.handed[0]?.conversation?.history?.[0];
      expect(entry?.attachmentNames).toEqual(['invoice.pdf']);
      expect(JSON.stringify(entry)).not.toContain('sha256');
    });

    it('names a participant who is not the contact as the panel names them, and leaves the author empty, for the channel to label, when the product does not know them', async () => {
      await customerSays('Me too', BO);
      await customerSays('And me', CY);
      await run(await reply({ includeConversation: true }));
      expect(channel.handed[0]?.conversation?.history?.slice(0, 3).map((entry) => entry.author)).toEqual(['', 'Bo Smith', 'Jane Doe']);
      expect(participantContacts.asked).toEqual([{ addresses: ['bo@example.org', 'cy@example.org'], productId: PRODUCT }]);
    });

    it('asks no directory when only the contact wrote', async () => {
      await customerSays('Still nothing');
      await run(await reply({ includeConversation: true }));
      expect(participantContacts.asked).toEqual([]);
    });

    it('keeps the history within its budget of characters: the newest messages that fit, and nothing older than the first one that does not', async () => {
      for (const letter of ['a', 'b', 'c', 'd']) await customerSays(letter.repeat(20_000));
      await run(await reply({ includeConversation: true }));
      const history = channel.handed[0]?.conversation?.history ?? [];
      expect(history.map((entry) => entry.body.charAt(0))).toEqual(['d', 'c', 'b']);
      expect(history.reduce((total, entry) => total + entry.body.length, 0)).toBeLessThanOrEqual(MAX_HISTORY_CHARACTERS);
    });
  });
});
