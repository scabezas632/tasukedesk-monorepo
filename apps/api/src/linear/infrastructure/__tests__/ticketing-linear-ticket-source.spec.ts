import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import type { EmailDetails } from '../../../ticketing/domain/message.js';
import { Message } from '../../../ticketing/domain/message.js';
import { Ticket } from '../../../ticketing/domain/ticket.js';
import { StoreTicketTexts } from '../../../ticketing/infrastructure/store-ticket-texts.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AgentDirectory } from '../../../ticketing/application/ports/agent.directory.js';
import type { MessageSnapshot, ReplyDetails } from '../../../ticketing/domain/message.js';
import { composeLinearComment } from '../../application/linear-comment-composer.js';
import type { LinearSyncedMessage } from '../../application/ports/linear-ticket-source.js';
import { composeLinearIssue } from '../../application/linear-issue-composer.js';
import { TicketingLinearTicketSource } from '../ticketing-linear-ticket-source.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const SNAPSHOT_EMAIL = 'ana.perez@cliente.example';
const CURRENT_EMAIL = 'ana@nuevo-cliente.example';
const PHONE = '+56 9 8765 4321';
const URL = 'https://desk.example.com/inbox/t1?product=a1';

const AGENT = '00000000-0000-7000-8000-0000000000d1';
const FIRST = '00000000-0000-7000-8000-0000000000e1';
/** The agents of the organization by display name: Ada only. */
const agents: AgentDirectory = { displayNameOf: (agentId: string): Promise<Option<string>> => Promise.resolve(agentId === AGENT ? Some('Ada Lovelace') : None) };

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);
const email = (overrides: Partial<EmailDetails>): EmailDetails => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [], ...overrides });

/**
 * Golden rule 7 through the real redaction (ADR-0104 §4, ADR-0070 §6), not a fake that redacts by itself: the issue Tasuke composes from what the ticketing
 * stores hold never carries the requester's e-mail, the one the ticket kept or the one the contact has now. Contacts hold no phone number (ADR-0104 §4,
 * `contacts/domain/contact.ts`), so Tasuke composes none; a phone the customer signs with leaves with the signature, which the first message is cut at.
 */
describe('TicketingLinearTicketSource with the shared ticket texts (golden rule 7)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let source: TicketingLinearTicketSource;
  let ticketId: string;
  let snapshotOpenedAt: Date;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const contacts = new InMemoryContactRepository();
    source = new TicketingLinearTicketSource({
      tickets,
      messages,
      attachments: new InMemoryAttachmentRepository(),
      products: new InMemoryProductRepository(),
      texts: new StoreTicketTexts({ tickets, contacts }),
      agents,
    });
    const snapshot = aTriageTicket({
      productId: PRODUCT,
      contactId: CONTACT,
      contact: { companyId: null, displayName: SNAPSHOT_EMAIL, email: SNAPSHOT_EMAIL },
      subject: `Write to ${CURRENT_EMAIL.toUpperCase()}`,
    });
    ticketId = snapshot.id;
    snapshotOpenedAt = snapshot.createdAt;
    const body = `It refuses my password, write to ${SNAPSHOT_EMAIL} or ${CURRENT_EMAIL}\n\n-- \nAna Pérez\n${PHONE}`;
    await run(async () => {
      await tickets.save(Ticket.fromSnapshot(snapshot));
      await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Ana Pérez', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null, lastActivityAt: null }));
      await messages.save(
        Message.fromSnapshot({
          id: FIRST,
          version: 0,
          ticketId,
          visibility: 'PUBLIC',
          author: { type: 'CONTACT', id: CONTACT },
          body,
          createdAt: new Date('2026-11-27T10:00:00Z'),
          reply: null,
          attachmentIds: [],
          email: email({ signatureStart: body.indexOf('-- ') }),
        }),
      );
    });
  });

  it('composes an issue with neither the e-mail the ticket kept, nor the one the contact has now, nor the phone of the signature', async () => {
    const content = (await run(() => source.contentOf(ticketId))).unwrap();

    const draft = composeLinearIssue({ content, ticketUrl: URL, includeFirstMessage: true });

    const everything = JSON.stringify(draft).toLowerCase();
    expect(everything).not.toContain(SNAPSHOT_EMAIL);
    expect(everything).not.toContain(CURRENT_EMAIL);
    expect(everything).not.toContain('8765');
    expect(draft.description).toContain('> It refuses my password, write to \\[correo del cliente\\] or \\[correo del cliente\\]');
    expect(draft.description).toContain('**Solicitante:** \\[correo del cliente\\]');
    expect(draft.title).toBe(`${content.number} Write to [correo del cliente]`);
  });

  describe('the messages a comment is made of (ADR-0124 §4)', () => {
    const at = new Date('2026-11-27T11:00:00Z');
    const reply = (overrides: Partial<ReplyDetails>): ReplyDetails => ({
      productId: PRODUCT, status: 'SCHEDULED', sendAt: at, sentAt: null, failureReason: null, effectsAppliedAt: null, channelWaitSince: null, channelWarnedAt: null,
      signature: null, senderName: 'Ada', awaitCustomerReply: false, sendNumber: 1, deliveryDelayedAt: null, bounceCode: null, ...overrides,
    });
    const save = async (id: string, overrides: Partial<MessageSnapshot>): Promise<void> => {
      await run(() => messages.save(Message.fromSnapshot({ id, version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body: 'Hello', createdAt: at, reply: null, attachmentIds: [], ...overrides })));
    };
    const read = async (id: string) => (await run(() => source.messageOf(ticketId, id))).unwrap();

    it('reads a later message of the requester cut at its signature, by the name the ticket keeps, and the comment carries no e-mail', async () => {
      const body = `Still failing, write to ${CURRENT_EMAIL}\n\n-- \nAna Pérez\n${PHONE}`;
      await save('00000000-0000-7000-8000-0000000000e2', { body, email: email({ messageId: 'CAF01@mail.example.org', signatureStart: body.indexOf('-- ') }) });

      const message = await read('00000000-0000-7000-8000-0000000000e2');

      expect(message).toMatchObject({ visibility: 'PUBLIC', author: 'CUSTOMER', delivered: true, openedTicket: false, copied: false, productId: PRODUCT, ticketOpenedAt: snapshotOpenedAt });
      const comment = JSON.stringify(composeLinearComment({ message: message as LinearSyncedMessage, ticketUrl: URL })).toLowerCase(); // the requester's, asserted above
      expect(comment).not.toContain(CURRENT_EMAIL);
      expect(comment).not.toContain(SNAPSHOT_EMAIL); // the display name the ticket kept is the address itself
      expect(comment).not.toContain('8765');
      expect(comment).toContain('still failing');
    });

    it('tells the message that opened the ticket apart, and answers none for a message of another ticket or none at all', async () => {
      expect(await read(FIRST)).toMatchObject({ openedTicket: true });
      expect((await run(() => source.messageOf('00000000-0000-7000-8000-0000000000c2', FIRST))).isNone()).toBe(true);
      expect((await run(() => source.messageOf(ticketId, '00000000-0000-7000-8000-0000000000e9'))).isNone()).toBe(true);
    });

    it('reads an agent\'s reply as delivered only once it was sent (golden rule 4), by the agent\'s name', async () => {
      await save('00000000-0000-7000-8000-0000000000e3', { author: { type: 'AGENT', id: AGENT }, reply: reply({}) });
      await save('00000000-0000-7000-8000-0000000000e4', { author: { type: 'AGENT', id: AGENT }, reply: reply({ status: 'SENT', sentAt: at }) });

      expect(await read('00000000-0000-7000-8000-0000000000e3')).toMatchObject({ author: 'AGENT', authorName: 'Ada Lovelace', delivered: false });
      expect(await read('00000000-0000-7000-8000-0000000000e4')).toMatchObject({ author: 'AGENT', delivered: true });
    });

    it('keeps a reply delivered once it was sent, even when it bounced later (ReplyDelivered fired then), and a reply that failed unsent undelivered', async () => {
      await save('00000000-0000-7000-8000-0000000000d1', { author: { type: 'AGENT', id: AGENT }, reply: reply({ status: 'FAILED', sentAt: at, failureReason: 'BOUNCED' }) });
      await save('00000000-0000-7000-8000-0000000000d2', { author: { type: 'AGENT', id: AGENT }, reply: reply({ status: 'FAILED', sentAt: null, failureReason: 'RETRIES_EXHAUSTED' }) });

      expect(await read('00000000-0000-7000-8000-0000000000d1')).toMatchObject({ delivered: true });
      expect(await read('00000000-0000-7000-8000-0000000000d2')).toMatchObject({ delivered: false });
    });

    it('reads a panel note as its plain text, a rule\'s note as nobody\'s, and a copied or imported message as a copy', async () => {
      await save('00000000-0000-7000-8000-0000000000e5', { visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: '**Check** the log', bodyFormat: 'MARKDOWN' });
      await save('00000000-0000-7000-8000-0000000000e6', { visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: '00000000-0000-7000-8000-0000000000b1' } });
      await save('00000000-0000-7000-8000-0000000000e7', { copiedFrom: { ticketId: '00000000-0000-7000-8000-0000000000c2', messageId: '00000000-0000-7000-8000-0000000000e8' } });
      await save('00000000-0000-7000-8000-0000000000e8', { externalId: 'zendesk:1', author: { type: 'IMPORTED', displayName: 'Old agent' } });

      expect(await read('00000000-0000-7000-8000-0000000000e5')).toMatchObject({ visibility: 'INTERNAL', author: 'AGENT', text: 'Check the log' });
      expect(await read('00000000-0000-7000-8000-0000000000e6')).toMatchObject({ author: 'OTHER', authorName: '' });
      expect(await read('00000000-0000-7000-8000-0000000000e7')).toMatchObject({ copied: true });
      expect(await read('00000000-0000-7000-8000-0000000000e8')).toMatchObject({ copied: true, author: 'OTHER' });
    });

    it('names the agent who wrote as the requester of an internal request (ADR-0110 §5)', async () => {
      await save('00000000-0000-7000-8000-0000000000ea', { writtenByAgentId: AGENT });

      expect(await read('00000000-0000-7000-8000-0000000000ea')).toMatchObject({ author: 'CUSTOMER', authorName: 'Ada Lovelace' });
    });
  });

  // ADR-0191 §5: no new issue nor comment says anything of a ticket whose data are frozen.
  it('has neither an issue nor a comment to make of a ticket whose data are frozen', async () => {
    expect((await run(() => source.contentOf(ticketId))).isSome()).toBe(true);
    expect((await run(() => source.messageOf(ticketId, FIRST))).isSome()).toBe(true);

    await run(() => freezeTicket(tickets, ticketId));

    expect((await run(() => source.contentOf(ticketId))).isNone()).toBe(true);
    expect((await run(() => source.messageOf(ticketId, FIRST))).isNone()).toBe(true);
  });
});
