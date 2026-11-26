import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { isAcceptableMessageBody, MAX_MESSAGE_BODY, Message } from '../message.js';
import { InvalidMessageDataError } from '../ticketing.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const FIRST = '00000000-0000-7000-8000-0000000000d1';
const SECRET_BODY = 'Please call me on +56 9 1234 5678, my email is canary.person@acme.example.com';

const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (): DomainContext => contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT, companyScope: false }, correlationId: 'corr-1' });
const customer = (body = SECRET_BODY): Message => expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body }, ctx()));
const note = (body = SECRET_BODY): Message => expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body }, ctx()));
const eventsOf = (message: Message) => message.peekEvents().map((e) => [e.type, e.payload]);

describe('Message (docs/03: public or internal; the body is personal data and never leaves the message)', () => {
  describe('a customer message', () => {
    it('is PUBLIC, written by the contact, with the body exactly as it was sent', () => {
      const message = customer();
      expect(message.toSnapshot()).toEqual({
        id: message.id,
        version: 0,
        ticketId: TICKET,
        visibility: 'PUBLIC',
        author: { type: 'CONTACT', id: CONTACT },
        body: SECRET_BODY,
        bodyFormat: 'PLAIN',
        createdAt: clock.now(),
        reply: null,
        attachmentIds: [],
      });
    });

    it('records one event of ids and the visibility, stamped with the actor and the correlation', () => {
      const message = customer();
      expect(eventsOf(message)).toEqual([['ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, visibility: 'PUBLIC' }]]);
      expect(message.peekEvents()[0]).toMatchObject({ aggregateType: 'Message', aggregateId: message.id, productId: PRODUCT, actor: { type: 'CONTACT', id: CONTACT }, correlationId: 'corr-1' });
    });

    it('is also the opening message of a ticket, which the id of the ticket event names and which announces nothing by itself', () => {
      const opening = expectOk(Message.openingMessage({ id: FIRST, ticketId: TICKET, contactId: CONTACT, body: SECRET_BODY }, ctx()));
      expect(opening.id).toBe(FIRST);
      expect(opening.toSnapshot()).toMatchObject({ visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body: SECRET_BODY });
      expect(opening.peekEvents()).toEqual([]); // ticket-opened already says it
    });
  });

  describe('an internal note', () => {
    it('is INTERNAL, written by the agent, and recorded as such', () => {
      const message = note();
      expect(message.toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AGENT', id: AGENT }, body: SECRET_BODY, ticketId: TICKET });
      expect(eventsOf(message)).toEqual([['ticketing.internal-note-added', { ticketId: TICKET, productId: PRODUCT, messageId: message.id, visibility: 'INTERNAL' }]]);
    });
  });

  // Golden rules 1 and 2: PUBLIC means the customer sees it; an agent never writes one here (ReplyToCustomer is the only way, Phase 2).
  it('has no way to make a PUBLIC message written by an agent, nor an INTERNAL one written by a contact', () => {
    const made = [customer(), expectOk(Message.openingMessage({ id: FIRST, ticketId: TICKET, contactId: CONTACT, body: 'x' }, ctx())), note()].map((m) => m.toSnapshot());
    expect(made.map((m) => [m.visibility, m.author.type])).toEqual([['PUBLIC', 'CONTACT'], ['PUBLIC', 'CONTACT'], ['INTERNAL', 'AGENT']]);
  });

  // Golden rule 7: events are ids and facts. The body can carry anything a person types.
  it('never puts any of the body in an event', () => {
    for (const message of [customer(), note()]) {
      const text = JSON.stringify(message.peekEvents());
      for (const secret of ['call me', '1234', 'canary', '@acme', SECRET_BODY]) expect(text).not.toContain(secret);
    }
  });

  describe('the body', () => {
    it('keeps what was typed: lines, tabs, indentation and any script, with no trimming or rewriting', () => {
      const body = '  Hola,\n\n\tnecesito ayuda con la factura ñandú 😀\r\n  gracias  ';
      expect(customer(body).toSnapshot().body).toBe(body);
      expect(note(body).toSnapshot().body).toBe(body);
    });

    it('accepts a body of exactly the maximum and refuses one character more', () => {
      expect(customer('x'.repeat(MAX_MESSAGE_BODY)).toSnapshot().body).toHaveLength(MAX_MESSAGE_BODY);
      expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'x'.repeat(MAX_MESSAGE_BODY + 1) }, ctx()), InvalidMessageDataError).field).toBe('body');
    });

    it.each([
      ['an empty body', ''],
      ['a body of blanks', '  \n\t  '],
      ['a body with a NUL character', 'hello\u0000world'],
    ])('refuses %s, both as a customer message and as a note', (_, body) => {
      expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body }, ctx()), InvalidMessageDataError).field).toBe('body');
      expect(expectErr(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body }, ctx()), InvalidMessageDataError).field).toBe('body');
      expect(expectErr(Message.openingMessage({ id: FIRST, ticketId: TICKET, contactId: CONTACT, body }, ctx()), InvalidMessageDataError).field).toBe('body');
    });

    // The use case that opens a ticket checks the body before it resolves a contact (a write): the same rule, asked without building a message.
    it.each([
      ['a body', 'hola', true],
      ['a body of exactly the maximum', 'x'.repeat(MAX_MESSAGE_BODY), true],
      ['an empty body', '', false],
      ['a body of blanks', ' \n ', false],
      ['a body over the maximum', 'x'.repeat(MAX_MESSAGE_BODY + 1), false],
      ['a body with a NUL character', 'a\u0000b', false],
    ])('answers whether %s is acceptable', (_, body, expected) => {
      expect(isAcceptableMessageBody(body)).toBe(expected);
    });

    // ADR-0073 §2, ADR-0104 §4 (1): the one place the customer's text is cut; a stored position that cannot be trusted cuts more, never less (fail closed).
    describe('cut before the signature and the quoted history', () => {
      const signed = 'Sigue sin funcionar\n\n-- \nJane Canary\n+56 9 1234 5678';
      const stored = (body: string, cuts: { quoteStart?: number | null; signatureStart?: number | null }): Message =>
        Message.fromSnapshot({
          id: FIRST, version: 0, ticketId: TICKET, visibility: 'PUBLIC', author: { type: 'CONTACT', id: CONTACT }, body, createdAt: new Date('2026-06-01T12:00:00Z'), reply: null, attachmentIds: [],
          email: { messageId: 'x@y', senderAuthenticated: true, quoteStart: cuts.quoteStart ?? null, truncated: false, rejectedAttachments: [], signatureStart: cuts.signatureStart ?? null, inlineImages: [] },
        });

      it('cuts at the signature, and at the first of the signature and the quote, with the blanks before the cut', () => {
        const message = stored(`${signed}\n\nEl lun escribió:\n> hola`, { signatureStart: signed.indexOf('-- '), quoteStart: signed.length + 2 });

        expect(message.textWithoutSignature()).toBe('Sigue sin funcionar');
        expect(message.textWithoutQuoteOrSignature()).toBe('Sigue sin funcionar');
        expect(stored(signed, {}).textWithoutQuoteOrSignature()).toBe(signed);
      });

      it.each([
        ['past the end of the body', signed.length + 5],
        ['negative', -1],
        ['not a whole number', 3.5],
        ['not a number at all', Number.NaN],
      ])('cuts the whole text for an assistant when a stored position is %s: the phone in the signature never leaves through the MCP', (_, at) => {
        expect(stored(signed, { signatureStart: at }).textWithoutQuoteOrSignature()).toBe('');
        expect(stored(signed, { quoteStart: at }).textWithoutQuoteOrSignature()).toBe('');
      });

      // The fail-closed blank is the MCP's alone (ADR-0104 §4): the Slack mirror keeps its ADR-0073 §2 cut, a plain slice at the stored position.
      it.each([
        ['past the end of the body', signed.length + 5, signed],
        ['negative', -1, signed.slice(0, -1)],
        ['not a whole number', 3.5, signed.slice(0, 3.5).trimEnd()],
      ])('keeps the previous cut for Slack when a stored position is %s', (_, at, expected) => {
        expect(stored(signed, { signatureStart: at }).textWithoutSignature()).toBe(expected);
      });
    });

    it('never echoes the body in the error', () => {
      const error = expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: `${SECRET_BODY}\u0000` }, ctx()), InvalidMessageDataError);
      expect(error.message).toBe('Invalid message data: body');
    });
  });

  it.each([
    ['a ticket that is not a UUID', { ticketId: 'IBU-1042' }, 'ticketId'],
    ['a product that is not a UUID', { productId: 'ibu' }, 'productId'],
    ['an author that is not a UUID', { contactId: 'jane' }, 'authorId'],
  ])('refuses a customer message with %s', (_, override, field) => {
    expect(expectErr(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'hi', ...override }, ctx()), InvalidMessageDataError).field).toBe(field);
  });

  it('refuses a note by an agent that is not a UUID, and an opening message with an id that is not one', () => {
    expect(expectErr(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: 'ada', body: 'hi' }, ctx()), InvalidMessageDataError).field).toBe('authorId');
    expect(expectErr(Message.openingMessage({ id: 'm1', ticketId: TICKET, contactId: CONTACT, body: 'hi' }, ctx()), InvalidMessageDataError).field).toBe('messageId');
  });

  // ADR-0085 §3: the id of a rule's note is derived by its run; one that is not a UUID is never stored.
  it.each([
    ['an id that is not a UUID', { id: 'note-1' }, 'messageId'],
    ['an id that is a UUID in another spelling', { id: '00000000-0000-7000-8000-0000000000F8' }, 'messageId'],
    ['a product that is not a UUID', { productId: 'ibu' }, 'productId'],
  ])('refuses the note of a rule with %s', (_, override, field) => {
    expect(expectErr(Message.automationNote({ ticketId: TICKET, productId: PRODUCT, ruleId: CONTACT, body: 'hi', ...override }, ctx()), InvalidMessageDataError).field).toBe(field);
  });

  describe('snapshots', () => {
    it('reloads exactly what was stored, with its version and no events', () => {
      const original = note();
      const reloaded = Message.fromSnapshot({ ...original.toSnapshot(), version: 1 });
      expect(reloaded.toSnapshot()).toEqual({ ...original.toSnapshot(), version: 1 });
      expect(reloaded.peekEvents()).toEqual([]);
    });

    it('hands out copies: changing a snapshot changes no message', () => {
      const message = customer();
      const snapshot = message.toSnapshot();
      snapshot.author.id = 'somebody-else';
      snapshot.createdAt.setFullYear(1999);
      expect(message.toSnapshot().author.id).toBe(CONTACT);
      expect(message.toSnapshot().createdAt.getFullYear()).toBe(2026);
    });
  });
});
