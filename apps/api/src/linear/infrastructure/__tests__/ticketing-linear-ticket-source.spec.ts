import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import type { EmailDetails } from '../../../ticketing/domain/message.js';
import { Message } from '../../../ticketing/domain/message.js';
import { Ticket } from '../../../ticketing/domain/ticket.js';
import { StoreTicketTexts } from '../../../ticketing/infrastructure/store-ticket-texts.js';
import { composeLinearIssue } from '../../application/linear-issue-composer.js';
import { TicketingLinearTicketSource } from '../ticketing-linear-ticket-source.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const SNAPSHOT_EMAIL = 'ana.perez@cliente.example';
const CURRENT_EMAIL = 'ana@nuevo-cliente.example';
const PHONE = '+56 9 8765 4321';
const URL = 'https://desk.example.com/inbox/t1?product=a1';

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
    });
    const snapshot = aTriageTicket({
      productId: PRODUCT,
      contactId: CONTACT,
      contact: { companyId: null, displayName: SNAPSHOT_EMAIL, email: SNAPSHOT_EMAIL },
      subject: `Write to ${CURRENT_EMAIL.toUpperCase()}`,
    });
    ticketId = snapshot.id;
    const body = `It refuses my password, write to ${SNAPSHOT_EMAIL} or ${CURRENT_EMAIL}\n\n-- \nAna Pérez\n${PHONE}`;
    await run(async () => {
      await tickets.save(Ticket.fromSnapshot(snapshot));
      await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Ana Pérez', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null }));
      await messages.save(
        Message.fromSnapshot({
          id: '00000000-0000-7000-8000-0000000000e1',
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
});
