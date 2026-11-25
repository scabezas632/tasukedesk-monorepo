import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import { CUSTOMER_EMAIL_MARK } from '../../application/customer-address-redaction.js';
import type { EmailDetails, StoredMessageSnapshot } from '../../domain/message.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { messageTextSourceOf } from '../../application/ticket-text.js';
import { StoreTicketTexts } from '../store-ticket-texts.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000c8';
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const FILE = '00000000-0000-7000-8000-0000000000f1';
const SNAPSHOT_EMAIL = 'jane.canary@acme.example.com';
const CURRENT_EMAIL = 'jane@new-acme.example.com';
const OTHER_EMAIL = 'bob@other.example.com';

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);

const email = (overrides: Partial<EmailDetails>): EmailDetails => ({ messageId: 'CAF00@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: null, inlineImages: [], ...overrides });

const aMessage = (ticketId: string, body: string, overrides: Partial<StoredMessageSnapshot> = {}): Message =>
  Message.fromSnapshot({ id: '00000000-0000-7000-8000-0000000000e1', version: 0, ticketId, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body, createdAt: new Date('2026-10-20T10:00:00Z'), reply: null, attachmentIds: [], ...overrides });

/**
 * ADR-0104 §4, ADR-0070 §6: the one reader every integration takes a person's text from (Slack, the MCP). In order: only what the customer wrote, plain text,
 * the contact's exact e-mails replaced, and the cut to a length. Neither Slack nor an assistant ever holds the address.
 */
describe('StoreTicketTexts: the shared reader of what a person wrote on a ticket (ADR-0104 §4)', () => {
  let tickets: InMemoryTicketRepository;
  let contacts: InMemoryContactRepository;
  let texts: StoreTicketTexts;
  let ticketId: string;
  let otherTicketId: string;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    contacts = new InMemoryContactRepository();
    texts = new StoreTicketTexts({ tickets, contacts });
    const snapshot = aTriageTicket({ contactId: CONTACT, contact: { companyId: null, displayName: 'Jane Doe', email: SNAPSHOT_EMAIL } });
    const other = aTriageTicket({ contactId: OTHER_CONTACT, contact: { companyId: null, displayName: 'Bob', email: OTHER_EMAIL } });
    ticketId = snapshot.id;
    otherTicketId = other.id;
    await run(async () => {
      await tickets.save(Ticket.fromSnapshot(snapshot));
      await tickets.save(Ticket.fromSnapshot(other));
      await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: CURRENT_EMAIL, displayName: 'Jane Doe', companyId: null, identities: [], bouncedAddress: null, bounceClearedAt: null }));
    });
  });

  describe('the e-mail of the contact', () => {
    it('replaces the one the ticket keeps and the one the contact has now, in any letter case, and leaves any other address', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], CUSTOMER_EMAIL_MARK));

      expect(redaction.redact(`${SNAPSHOT_EMAIL.toUpperCase()} · ${CURRENT_EMAIL} · soporte@acme.example.com`)).toBe(
        "[customer's e-mail] · [customer's e-mail] · soporte@acme.example.com",
      );
    });

    it('covers the contacts of every ticket given, and adds none for a ticket or a contact that is gone', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId, otherTicketId, '00000000-0000-7000-8000-0000000000ff'], '[x]'));

      expect(redaction.redact(`${CURRENT_EMAIL} ${OTHER_EMAIL}`)).toBe('[x] [x]');
    });

    it('takes the tickets as they were already read, without reading them again', async () => {
      const found = await run(() => tickets.findById(ticketId));
      const redaction = await run(() => texts.redactionOfTickets([found.unwrap().toSnapshot()], '[x]'));

      expect(redaction.redact(SNAPSHOT_EMAIL)).toBe('[x]');
    });
  });

  describe('the text of a message', () => {
    const signed = `No puedo entrar, escríbanme a ${SNAPSHOT_EMAIL}\n\n-- \nJane Doe\n+56 9 1234 5678`;
    const quoted = `Sigue sin funcionar\n\nEl lun, ${CURRENT_EMAIL} escribió:\n> hola`;

    it('keeps only what the customer wrote: cut at the first of the signature and the quote, with the e-mail replaced in what stays', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], CUSTOMER_EMAIL_MARK));

      expect(redaction.messageText(aMessage(ticketId, signed, { email: email({ signatureStart: signed.indexOf('-- ') }) }), { cut: 'QUOTE_OR_SIGNATURE' })).toEqual({
        text: "No puedo entrar, escríbanme a [customer's e-mail]",
        truncated: false,
      });
      expect(redaction.messageText(aMessage(ticketId, quoted, { email: email({ quoteStart: quoted.indexOf('El lun') }) }), { cut: 'QUOTE_OR_SIGNATURE' }).text).toBe('Sigue sin funcionar');
    });

    it('cuts only at the signature when asked to, as the Slack mirror does (ADR-0073 §2), and keeps the quote', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], '[x]'));

      expect(redaction.messageText(aMessage(ticketId, quoted, { email: email({ quoteStart: quoted.indexOf('El lun') }) }), { cut: 'SIGNATURE' }).text).toBe(
        'Sigue sin funcionar\n\nEl lun, [x] escribió:\n> hola',
      );
    });

    it('gives a markdown body as its plain text, never its marks nor HTML, with the image label asked for (ADR-0087 §9)', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], '[x]'));
      const markdown = aMessage(ticketId, `Revisá la **factura** de [marzo](https://portal.example/f) con ${SNAPSHOT_EMAIL}\n\n![el recibo](attachment:${FILE})`, {
        author: { type: 'AGENT', id: AGENT },
        bodyFormat: 'MARKDOWN',
        attachmentIds: [FILE],
      });

      expect(redaction.messageText(markdown, { cut: 'QUOTE_OR_SIGNATURE', image: (alt) => `[image: ${alt}]` }).text).toBe(
        'Revisá la factura de marzo <https://portal.example/f> con [x]\n\n[image: el recibo]',
      );
    });

    it('cuts to the length asked for, in characters, after the e-mail is replaced, so that no piece of an address is left', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], '[x]'));
      const message = aMessage(ticketId, `Hi ${SNAPSHOT_EMAIL} 😀😀`);

      expect(redaction.messageText(message, { cut: 'QUOTE_OR_SIGNATURE', maxLength: 6 })).toEqual({ text: 'Hi [x]', truncated: true });
      expect(redaction.messageText(message, { cut: 'QUOTE_OR_SIGNATURE', maxLength: 8 })).toEqual({ text: 'Hi [x] 😀', truncated: true });
      expect(redaction.messageText(message, { cut: 'QUOTE_OR_SIGNATURE', maxLength: 9 })).toEqual({ text: 'Hi [x] 😀😀', truncated: false });
    });
  
    it('gives the same text from the parts of a message a view already read as from the message itself, without reading it again', async () => {
      const redaction = await run(() => texts.redactionOf([ticketId], '[x]'));
      const messages = [
        aMessage(ticketId, signed, { email: email({ signatureStart: signed.indexOf('-- ') }) }),
        aMessage(ticketId, quoted, { email: email({ quoteStart: quoted.indexOf('El lun'), signatureStart: quoted.length - 1 }) }),
        aMessage(ticketId, `La **factura** de ${CURRENT_EMAIL}`, { author: { type: 'AGENT', id: AGENT }, bodyFormat: 'MARKDOWN' }),
      ];

      for (const message of messages) {
        for (const cut of ['QUOTE_OR_SIGNATURE', 'SIGNATURE'] as const) {
          expect(redaction.sourceText(messageTextSourceOf(message.toSnapshot()), { cut, maxLength: 20 })).toEqual(redaction.messageText(message, { cut, maxLength: 20 }));
        }
      }
    });
  });
});
